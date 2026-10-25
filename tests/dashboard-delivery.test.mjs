import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, acceptanceSummary, rankNeeds, repeatedFailures, budgetState, releaseGroups, releaseSummary, notificationReason } from '../dashboard/fold.js';

const at = n => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const event = (ticket, n, stage, status, extra = {}) => ({ ticket, ts: at(n), stage, status, repo: 'acme/app', ...extra });
const proof = (text = 'Works', status = 'passed', evidence = [{ label: 'npm test', url: 'https://ci.test/run' }]) => [{ id: 'AC-1', text, status, evidence }];

test('acceptance snapshots preserve unknown and empty, reject malformed snapshots, and require proof after text changes', () => {
  const base = event('A', 0, 'classify', 'ok');
  assert.equal(acceptanceSummary(fold([base])[0]).recorded, false);
  assert.deepEqual(acceptanceSummary(fold([base, event('A', 1, 'implement', 'start', { data: { acceptance: [] } })])[0]), { recorded: true, total: 0, passed: 0, missing: 0, failed: 0 });
  const events = [base, event('A', 1, 'implement', 'start', { data: { acceptance: proof() } }), event('A', 2, 'review', 'start', { data: { acceptance: proof('Works better', 'passed', []) } })];
  const [changed] = fold(events);
  assert.deepEqual(acceptanceSummary(changed), { recorded: true, total: 1, passed: 0, missing: 1, failed: 0 });
  assert.deepEqual(changed.acceptance[0].evidence, []);
  const invalid = event('A', 3, 'review', 'wait', { data: { acceptance: [...proof(), ...proof()] } });
  assert.deepEqual(fold([...events, invalid])[0].acceptance, changed.acceptance);
  assert.equal(acceptanceSummary(fold([...events, event('A', 4, 'review', 'ok', { data: { acceptance: proof('Works better') } })])[0]).passed, 1);
});

test('changed criteria cannot reuse prior proof and only safe proof links pass', () => {
  const first = event('A', 0, 'implement', 'ok', { data: { acceptance: proof() } });
  const stale = fold([first, event('A', 1, 'review', 'ok', { data: { acceptance: proof('Changed') } })])[0];
  assert.deepEqual(stale.acceptance[0], { id: 'AC-1', text: 'Changed', status: 'pending', evidence: [] });
  for (const url of ['http://ci.test/run', '/reports/result_1.html', '/reports/result-2.md']) {
    assert.equal(acceptanceSummary(fold([event('B', 0, 'implement', 'ok', { data: { acceptance: proof('Works', 'passed', [{ label: 'Proof', url }]) } })])[0]).passed, 1);
  }
  for (const url of ['javascript:alert(1)', '/reports/../secret.html', '/reports/result.pdf']) {
    assert.equal(acceptanceSummary(fold([event('C', 0, 'implement', 'ok', { data: { acceptance: proof('Works', 'passed', [{ label: 'Proof', url }]) } })])[0]).passed, 0);
  }
  const fresh = fold([first, event('A', 1, 'review', 'ok', { data: { acceptance: proof('Changed', 'passed', [{ label: 'New proof', url: 'https://ci.test/new' }]) } })])[0];
  assert.equal(acceptanceSummary(fresh).passed, 1);
});

test('reordered, duplicated, and subset proof cannot pass changed criteria', () => {
  const original = [{ label: 'CI', url: 'https://ci.test/run' }, { label: 'Report', url: '/reports/result.html' }];
  const first = event('A', 0, 'implement', 'ok', { data: { acceptance: proof('Before', 'passed', original) } });
  const staleProof = [
    [{ url: '/reports/result.html', label: 'Report' }, { url: 'https://ci.test/run', label: 'CI' }],
    [original[1], original[1], original[0]],
    [original[0]],
  ];
  for (const evidence of staleProof) {
    const changed = fold([first, event('A', 1, 'review', 'ok', { data: { acceptance: proof('After', 'passed', evidence) } })])[0];
    assert.deepEqual(changed.acceptance[0], { id: 'AC-1', text: 'After', status: 'pending', evidence: [] });
  }
  const fresh = fold([first, event('A', 1, 'review', 'ok', { data: { acceptance: proof('After', 'passed', [...staleProof[0], { label: 'New CI', url: 'http://ci.test/new' }]) } })])[0];
  assert.equal(acceptanceSummary(fresh).passed, 1);
});

test('budget metadata validates, clears, handles unknown and overflow, and has stable notification text', () => {
  const usage = total => ({ input: total, output: 0, cached: 0, cacheWrite: 0, total });
  const initial = event('A', 0, 'implement', 'start', { data: { tokenBudget: { limit: 10 } } });
  assert.equal(budgetState(fold([initial])[0]).level, 'unknown');
  const warning = fold([initial, event('A', 1, 'implement', 'wait', { sessionId: 's', usage: usage(8) })])[0];
  assert.equal(budgetState(warning).level, 'warning');
  assert.equal(notificationReason(warning), 'Token budget warning');
  assert.equal(notificationReason(fold([initial, event('A', 1, 'implement', 'wait', { sessionId: 's', usage: usage(9) })])[0]), notificationReason(warning));
  assert.equal(budgetState(fold([initial, event('A', 1, 'implement', 'wait', { sessionId: 's', usage: usage(10) })])[0]).level, 'exceeded');
  assert.equal(budgetState(fold([initial, event('A', 1, 'implement', 'wait', { data: { tokenBudget: { limit: -1 } } })])[0]).limit, 10);
  assert.equal(budgetState(fold([initial, event('A', 1, 'implement', 'wait', { data: { tokenBudget: null } })])[0]).level, 'none');
  const overflow = fold([initial, event('A', 1, 'implement', 'wait', { sessionId: 's', usage: usage(Number.MAX_SAFE_INTEGER) }), event('A', 2, 'implement', 'wait', { sessionId: 's2', usage: usage(1) })])[0];
  assert.equal(budgetState(overflow).level, 'unknown');
});

test('rank counts unique transitive downstream tickets without self or cycles and uses oldest wait', () => {
  const url = id => `https://github.com/acme/app/issues/${id}`;
  const dependency = id => ({ blocked: true, dependencies: [{ url: url(id), merged: false }] });
  const tickets = fold([
    event('1', 0, 'workspace', 'needs', { url: url(1), data: dependency(3) }),
    event('2', 1, 'workspace', 'needs', { url: url(2), data: dependency(1) }),
    event('3', 2, 'workspace', 'needs', { url: url(3), data: dependency(2) }),
    event('4', 3, 'workspace', 'needs', { url: url(4), data: dependency(1) }),
    event('5', 4, 'workspace', 'needs', { url: url(5), data: { blocked: true, dependencies: [{ url: url(5), merged: false }] } }),
  ]);
  const ranked = rankNeeds(tickets);
  assert.equal(ranked.find(t => t.id === '1').downstreamCount, 3);
  assert.deepEqual(ranked.find(t => t.id === '1').downstreamIds, ['2', '3', '4']);
  assert.equal(ranked.find(t => t.id === '5').downstreamCount, 0);
  assert.equal(ranked[0].id, '1');
});

test('repeated failure groups distinct attempts, ignores polling, and resolves only on explicit fresh result', () => {
  const finding = { path: 'src/a.js', problem: 'Null item' };
  const events = [event('A', 0, 'review', 'start'), event('A', 1, 'review', 'fail', { data: { findings: [finding], head: 'a' } }), event('A', 2, 'review', 'fail', { data: { findings: [finding], head: 'a' } }), event('A', 3, 'review', 'start', { data: { head: 'b' } }), event('A', 4, 'review', 'fail', { data: { findings: [finding], head: 'b' } })];
  const [ticket] = fold(events);
  assert.equal(repeatedFailures(ticket)[0].count, 2);
  assert.deepEqual(repeatedFailures(ticket)[0].attempts.map(a => a.head), ['a', 'b']);
  assert.equal(repeatedFailures(ticket)[0].resolved, false);
  assert.equal(repeatedFailures(fold([...events, event('A', 5, 'review', 'ok', { data: { findings: [] } })])[0])[0].resolved, true);
  const ci = fold([event('B', 0, 'staging', 'start'), event('B', 1, 'staging', 'fail', { detail: 'Deploy failed' }), event('B', 2, 'staging', 'fail', { detail: 'Deploy failed' }), event('B', 3, 'staging', 'start'), event('B', 4, 'staging', 'fail', { detail: 'Deploy failed' })])[0];
  assert.equal(repeatedFailures(ci)[0].count, 2);
});

test('review wait and fail events count each invocation, including stage reentry', () => {
  const finding = { severity: 'P2', path: 'src/a.js', problem: 'Null item' };
  const review = (n, status, extra = {}) => event('A', n, 'review', status, extra);
  const events = [review(0, 'wait'), review(1, 'fail', { data: { findings: [finding] } }), review(2, 'fail', { data: { findings: [finding] } }), review(3, 'wait'), review(4, 'wait'), review(5, 'fail', { data: { findings: [finding] } })];
  assert.equal(repeatedFailures(fold(events)[0])[0].count, 2);
  const reentry = [review(0, 'wait'), review(1, 'fail', { data: { findings: [finding] } }), event('A', 2, 'implement', 'ok'), review(3, 'wait'), review(4, 'fail', { data: { findings: [finding] } })];
  assert.equal(repeatedFailures(fold(reentry)[0])[0].count, 2);
});

test('release groups stay within repos and expose missing proof, staging, merge and dependency blockers', () => {
  const ready = id => [event(id, 0, 'merge', 'ok', { data: { acceptance: proof(), release: 'v1' }, pr: 'https://github.com/acme/app/pull/1' }), event(id, 1, 'staging', 'ok', { link: 'https://ci.test/deploy' })];
  const tickets = fold([...ready('A'), event('B', 0, 'merge', 'ok', { data: { release: 'v1' } }), event('C', 0, 'merge', 'ok', { repo: 'acme/other', data: { release: 'v1', acceptance: proof() } }), event('D', 0, 'classify', 'ok', { type: 'spike' }), event('E', 0, 'classify', 'ok')]);
  const groups = releaseGroups(tickets);
  assert.equal(groups.length, 3);
  const group = groups.find(g => g.repo === 'acme/app' && g.release === 'v1');
  assert.deepEqual([group.ready, group.total], [1, 2]);
  assert(group.tickets.find(t => t.ticket.id === 'B').blockers.includes('Acceptance proof missing or failed'));
  assert.match(releaseSummary(group), /Evidence: https:\/\/ci\.test\/run/);
  assert.equal(groups.find(g => g.release === '').total, 1);
  assert.equal(groups.find(g => g.repo === 'acme/other').ready, 0);
});

test('an unresolved single failure blocks release after a later stage; a pass clears it', () => {
  const base = [event('A', 0, 'review', 'fail', { detail: 'CI failed', data: { acceptance: proof(), release: 'v2' } }), event('A', 1, 'merge', 'ok'), event('A', 2, 'staging', 'ok')];
  assert(releaseGroups(fold(base))[0].tickets[0].blockers.includes('Current failure'));
  const resolved = [base[0], event('A', 1, 'review', 'ok'), event('A', 2, 'merge', 'ok'), event('A', 3, 'staging', 'ok')];
  assert.equal(releaseGroups(fold(resolved))[0].ready, 1);
});

test('a passing review with P3 findings does not block release, but current needs does', () => {
  const base = [event('A', 0, 'review', 'ok', { data: { acceptance: proof(), release: 'v3', verdict: 'pass', findings: [{ severity: 'P3', path: 'src/a.js', problem: 'Minor concern' }] } }), event('A', 1, 'merge', 'ok'), event('A', 2, 'staging', 'ok')];
  assert.equal(releaseGroups(fold(base))[0].ready, 1);
  const needs = fold([...base, event('A', 3, 'review', 'needs', { detail: 'Reviewer unavailable' })]);
  assert(releaseGroups(needs)[0].tickets[0].blockers.includes('Needs attention'));
});
