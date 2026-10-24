import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { summarize, fold } from '../dashboard/fold.js';
import { staging, checkState } from '../skills/ticket/scripts/staging.mjs';
import { retryChecks } from '../skills/ticket/scripts/retry-checks.mjs';
import { dependencyRefs, dependencies } from '../skills/ticket/scripts/dependencies.mjs';
import { validateJob } from '../skills/ticket/scripts/waiters.mjs';
import { revert } from '../skills/ticket/scripts/revert.mjs';
import { upload } from '../skills/ticket/scripts/evidence.mjs';

test('stage statistics exclude active/skipped visits, include zero and use median/nearest-rank p90', () => {
  const tickets = [0, 10, 20, 100].map(ms => ({ stages: { review: { start: '2026-01-01T00:00:00Z', end: new Date(Date.parse('2026-01-01T00:00:00Z') + ms).toISOString(), status: 'ok' } } }));
  tickets.push({ stages: { review: { start: '2026-01-01T00:00:00Z', end: null } } });
  tickets.push({ stages: { review: { start: '2026-01-01T00:00:00Z', end: '2026-01-01T00:01:00Z', status: 'skip' } } });
  const stats = summarize(tickets);
  assert.deepEqual(stats.stages.find(s => s.key === 'review'), { key: 'review', count: 4, median: 15, p90: 100 });
  assert.equal(stats.stages[0].median, null);
  assert.equal(stats.reported, 0);
});

test('usage rollups retain cumulative session snapshots and distinguish unknown from zero', () => {
  const events = [1, 2].map((n) => ({ ticket: 'A', stage: 'implement', status: 'start', ts: `2026-01-01T00:00:0${n}Z`, sessionId: 's', usage: { input: n, output: n, cached: 0, cacheWrite: 0, total: n * 2 } }));
  const stats = summarize([...fold(events), { stages: {} }, { stages: {}, usage: { total: 0 } }]);
  assert.equal(stats.tokens, 4);
  assert.equal(stats.reported, 2);
});

test('staging accepts a deploy on an intermediate descendant, never on divergent history', () => {
  const calls = [];
  const api = endpoint => {
    calls.push(endpoint);
    if (endpoint.endsWith('/acme/app')) return { default_branch: 'main' };
    if (endpoint.endsWith('/commits/main')) return { sha: 'newest' };
    if (endpoint.includes('/compare/')) return endpoint.includes('?') ? [{ status: 'ahead', commits: [{ sha: 'deployed' }, { sha: 'newest' }] }] : { status: 'ahead' };
    return { check_runs: endpoint.includes('/deployed/') ? [{ name: 'deploy-staging', status: 'completed', conclusion: 'success', details_url: 'https://ci.test/deploy' }] : [] };
  };
  assert.equal(staging('acme/app', 'merge', /deploy/i, api).status, 'deployed');
  assert(calls.some(c => c.includes('/deployed/')));
  assert.equal(staging('acme/app', 'merge', /deploy/i, e => e.includes('/compare/') ? [{ status: 'diverged', commits: [{ sha: 'deployed' }] }] : api(e)).status, 'missing');
  assert.equal(staging('acme/app', 'merge', /deploy/i, e => e.endsWith('...deployed') ? { status: 'diverged' } : api(e)).status, 'missing');
  for (const conclusion of ['skipped', 'neutral', null]) assert.equal(checkState([{ name: 'deploy', status: 'completed', conclusion }], /deploy/).status, 'pending');
});

test('staging recovers failed or pending checks only from the newest eligible descendant', () => {
  const failed = [{ name: 'deploy-staging', status: 'completed', conclusion: 'failure', details_url: 'https://ci.test/failed' }];
  const success = [{ name: 'deploy-staging', status: 'completed', conclusion: 'success', details_url: 'https://ci.test/recovered' }];
  const makeApi = ({ descendantRuns = success, ancestry = 'ahead' } = {}) => endpoint => {
    if (endpoint.endsWith('/check-runs?per_page=100')) return { check_runs: endpoint.includes('/merge/') ? failed : descendantRuns };
    if (endpoint.endsWith('/acme/app')) return { default_branch: 'main' };
    if (endpoint.endsWith('/commits/main')) return { sha: 'newest' };
    if (endpoint.includes('/compare/')) return endpoint.includes('?') ? [{ status: 'ahead', commits: [{ sha: 'fixed' }, { sha: 'newest' }] }] : { status: ancestry };
    throw new Error(`Unexpected API call: ${endpoint}`);
  };
  assert.deepEqual(staging('acme/app', 'merge', /deploy/i, makeApi()), { status: 'deployed', url: 'https://ci.test/recovered' });
  assert.equal(staging('acme/app', 'merge', /deploy/i, makeApi({ descendantRuns: [] })).status, 'failed');
  assert.equal(staging('acme/app', 'merge', /deploy/i, makeApi({ ancestry: 'diverged' })).status, 'failed');
});

test('Jenkins retries persist across sessions, wait for stale API results, and stop after another failure', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koutei-retries-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let completed_at = 'first', posts = 0;
  const api = (endpoint, method) => method ? posts++ : { check_runs: [{ id: 1, app: { slug: 'jenkins' }, conclusion: 'failure', completed_at }] };
  assert.equal(retryChecks('acme/app', 'head', api, dir), true);
  assert.equal(retryChecks('acme/app', 'head', api, dir), 'waiting');
  completed_at = 'second';
  assert.equal(retryChecks('acme/app', 'head', api, dir), false);
  assert.equal(posts, 1);
  assert.equal(retryChecks('acme/app', 'other', () => ({ check_runs: [{ id: 2, app: { slug: 'other' }, conclusion: 'failure' }] }), dir), false);
  const denied = (endpoint, method) => { if (method) throw new Error('403'); return api(endpoint); };
  assert.throws(() => retryChecks('acme/app', 'denied', denied, dir), /403/);
  assert.equal(retryChecks('acme/app', 'denied', denied, dir), false);
});

test('dependencies deduplicate refs and require a merged PR rather than a closed issue', () => {
  assert.deepEqual(dependencyRefs('Depends on #2, #2, acme/other#3\nNotes #4', 'acme/app'), ['https://github.com/acme/app/issues/2', 'https://github.com/acme/other/issues/3']);
  let state = 'OPEN';
  const run = args => JSON.stringify(args[0] === 'issue' ? { url: 'https://github.com/acme/app/issues/1', body: 'Depends on #2' } : [{ url: 'https://github.com/acme/app/pull/10', state, headRefName: 'feat/base', headRepositoryOwner: { login: 'acme' }, body: 'Refs #2' }]);
  assert.equal(dependencies('1', run).base, 'feat/base');
  assert.equal(dependencies('1', run).blocked, true);
  state = 'MERGED';
  assert.equal(dependencies('1', run).blocked, false);
  assert.equal(dependencies('1', run).base, null);
});

test('dependencies find short issue references in the dependency repository and deduplicate search results', () => {
  const searches = [];
  const run = args => {
    if (args[0] === 'issue') return JSON.stringify({ url: 'https://github.com/acme/other/issues/1', body: 'Depends on #2' });
    searches.push(args[args.indexOf('--search') + 1]);
    return JSON.stringify([{ url: 'https://github.com/acme/other/pull/20', state: 'OPEN', headRefName: 'feat/dependency', headRepositoryOwner: { login: 'acme' }, body: 'Fixes #2' }]);
  };
  const result = dependencies('1', run);
  assert.deepEqual(searches, ['https://github.com/acme/other/issues/2 in:body', '#2 in:body']);
  assert.deepEqual(result.dependencies, [{ url: 'https://github.com/acme/other/issues/2', merged: false, pr: 'https://github.com/acme/other/pull/20', branch: 'feat/dependency' }]);
  assert.equal(result.blocked, true);
});

test('dependency blockers persist while implementing and clear after a fresh merged result', () => {
  const event = (n, stage, status, data) => ({ ticket: 'A', ts: `2026-01-01T00:00:0${n}Z`, stage, status, data });
  const events = [event(1, 'workspace', 'needs', { blocked: true, dependencies: [{ url: 'https://github.com/acme/app/issues/2', merged: false }] }), event(2, 'implement', 'start')];
  assert.equal(fold(events)[0].needsYou, true);
  assert.match(fold(events)[0].needsDetail, /Blocked: depends on/);
  events.push(event(3, 'implement', 'ok', { blocked: false, dependencies: [] }));
  assert.equal(fold(events)[0].needsYou, false);
});

test('persistent waiters validate targets and retain explicit merge authorization', () => {
  const job = { ticket: 'A', cwd: process.cwd(), kind: 'pr', target: '42', flags: [] };
  assert.deepEqual(validateJob(job).flags, []);
  assert.throws(() => validateJob({ ...job, target: '--help' }), /target/);
  assert.throws(() => validateJob({ ...job, flags: ['--admin'] }), /flags/);
  assert.throws(() => validateJob({ ...job, kind: 'staging', target: 'a'.repeat(40), flags: ['--merge'] }), /flags/);
});

test('revert checks merge state and creates a draft through the existing gh command', () => {
  const calls = [];
  const result = revert('42', args => { calls.push(args); return args[1] === 'view' ? JSON.stringify({ state: 'MERGED', url: 'https://github.com/acme/app/pull/42', baseRefName: 'main', mergeCommit: { oid: 'a'.repeat(40) } }) : 'https://github.com/acme/app/pull/43'; });
  assert.equal(result.base, 'main');
  assert(calls[1].includes('--draft'));
  assert.throws(() => revert('42', () => JSON.stringify({ state: 'OPEN' })), /merged PR/);
});

test('evidence requires opt-in and public repository consent before writes', t => {
  const old = process.env.KOUTEI_EVIDENCE_UPLOAD;
  const publicOld = process.env.KOUTEI_PUBLIC_EVIDENCE;
  t.after(() => { if (old === undefined) delete process.env.KOUTEI_EVIDENCE_UPLOAD; else process.env.KOUTEI_EVIDENCE_UPLOAD = old; if (publicOld === undefined) delete process.env.KOUTEI_PUBLIC_EVIDENCE; else process.env.KOUTEI_PUBLIC_EVIDENCE = publicOld; });
  delete process.env.KOUTEI_EVIDENCE_UPLOAD;
  assert.throws(() => upload(['fake.png'], () => assert.fail('remote call')), /Opt in/);
  process.env.KOUTEI_EVIDENCE_UPLOAD = '1'; delete process.env.KOUTEI_PUBLIC_EVIDENCE;
  assert.throws(() => upload(['fake.png'], args => { assert.equal(args[0], 'repo'); return JSON.stringify({ isPrivate: false }); }), /Public repository/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koutei-evidence-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'screen.png'); fs.writeFileSync(file, 'sanitized test fixture');
  const writes = [];
  const urls = upload([file], (args, options) => {
    if (args[0] === 'repo') return JSON.stringify({ isPrivate: true, nameWithOwner: 'acme/app' });
    const endpoint = args[1];
    if (endpoint.endsWith('/git/ref/heads/koutei-evidence')) throw new Error('HTTP 404');
    const body = JSON.parse(options.input); writes.push({ endpoint, body });
    return JSON.stringify({ sha: endpoint.endsWith('/git/commits') ? 'commit' : 'object' });
  });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /blob\/commit\/.+\/screen.png\?raw=true$/);
  assert.deepEqual(writes.find(w => w.endpoint.endsWith('/git/commits')).body.parents, []);
  assert.equal(writes.at(-1).body.ref, 'refs/heads/koutei-evidence');
  assert.throws(() => upload([file, file], args => JSON.stringify({ isPrivate: true })), /unique/);
});
