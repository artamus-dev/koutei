import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fold, agentHealth, resumePrompt, ticketMatches, notificationReason, timeBreakdown } from '../dashboard/fold.js';
import { pulse } from '../skills/ticket/scripts/heartbeat.mjs';
const event = (min, stage, status, extra = {}) => ({ ts: new Date(Date.UTC(2026, 0, 1, 0, min)).toISOString(), ticket: 'FAKE-1', stage, status, ...extra });

test('heartbeat is session-scoped and never changes workflow progress', () => {
  const events = [event(0, 'implement', 'start', { sessionId: 'a' }), event(1, 'heartbeat', 'start', { sessionId: 'a' })];
  const [t] = fold(events);
  assert.equal(t.stage, 'implement'); assert.equal(t.events.length, 1); assert.equal(t.updated, events[0].ts);
  assert.equal(agentHealth(t, Date.parse(events[1].ts) + 90000), 'Agent connected');
  assert.equal(agentHealth(t, Date.parse(events[1].ts) + 90001), 'Heartbeat overdue');
  assert.equal(agentHealth(fold([...events, event(2, 'heartbeat', 'ok', { sessionId: 'a' })])[0]), 'Agent disconnected');
  const [next] = fold([...events, event(2, 'implement', 'start', { sessionId: 'b' }), event(3, 'heartbeat', 'start', { sessionId: 'a' })]);
  assert.equal(agentHealth(next), 'Heartbeat unavailable');
  assert.deepEqual(fold([event(0, 'heartbeat', 'start', { sessionId: 'a' })]), []);
});

test('resume includes recorded context, safe missing values and independent requests', () => {
  const [t] = fold([event(0, 'workspace', 'ok', { worktree: '/fake/work', branch: 'fake', title: 'Fake title', pr: 'https://example.test/pull/42' }), event(1, 'implement', 'start'), event(2, 'request', 'needs', { detail: 'Choose region', data: { id: 'region', kind: 'answer' } })]);
  const prompt = resumePrompt(t);
  for (const part of ['/fake/work', 'fake', 'Workspace', 'Choose region', 'pull/42', 'approval gates']) assert.ok(prompt.includes(part));
  assert.ok(resumePrompt(fold([event(0, 'classify', 'start')])[0]).includes('locate the existing worktree'));
  assert.equal(ticketMatches(t, { q: 'PULL/42', status: 'blocked' }), true);
  assert.equal(ticketMatches(t, { status: 'failed' }), false);
  assert.equal(ticketMatches(t, { q: 'missing' }), false);
  assert.equal(notificationReason(t), 'Answer: Choose region');
  assert.equal(notificationReason(fold([event(0, 'implement', 'start')])[0]), '');
  assert.equal(notificationReason(fold([event(0, 'staging', 'ok', { link: 'https://example.test' })])[0]), 'Staging deployed');
});

test('timing counts retries once and freezes at the supplied archive time', () => {
  const [t] = fold([event(0, 'implement', 'start'), event(2, 'implement', 'fail'), event(3, 'implement', 'ok'), event(5, 'review', 'start'), event(7, 'review', 'needs'), event(10, 'review', 'ok'), event(11, 'staging', 'wait')]);
  assert.deepEqual(timeBreakdown(t, Date.parse(event(15).ts)), { implement: 180000, review: 120000, approval: 180000, deploy: 240000, other: 0 });
  assert.equal(Object.values(timeBreakdown(t, Date.parse(event(15).ts))).reduce((a,b) => a+b), 720000);
});

test('heartbeat respects Clear locks, replacement sessions, completion and missing histories', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koutei-heartbeat-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'FAKE-1.jsonl');
  const save = e => fs.writeFileSync(file, JSON.stringify(e) + '\n');
  assert.equal(pulse(file, 'FAKE-1', 'a', process.pid), false);
  assert.equal(fs.existsSync(file), false);
  save(event(0, 'implement', 'start', { sessionId: 'a' }));
  fs.mkdirSync(file + '.event-lock');
  assert.equal(pulse(file, 'FAKE-1', 'a', process.pid), true);
  fs.rmdirSync(file + '.event-lock');
  assert.equal(pulse(file, 'FAKE-1', 'a', process.pid), true);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1)).stage, 'heartbeat');
  save(event(0, 'implement', 'start', { sessionId: 'b' }));
  assert.equal(pulse(file, 'FAKE-1', 'a', process.pid), false);
  save(event(0, 'done', 'ok', { sessionId: 'a' }));
  assert.equal(pulse(file, 'FAKE-1', 'a', process.pid), false);
});


test('independent requests count as human wait without double counting work', () => {
  const [t] = fold([event(0, 'implement', 'start'), event(1, 'request', 'needs', { detail: 'Fake question', data: { id: 'q', kind: 'answer' } }), event(3, 'request', 'ok', { data: { id: 'q' } }), event(4, 'implement', 'ok')]);
  assert.deepEqual(timeBreakdown(t), { implement: 120000, review: 0, approval: 120000, deploy: 0, other: 0 });
});

test('heartbeat records process exit and tolerates malformed log lines', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koutei-exit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'FAKE-1.jsonl');
  fs.writeFileSync(file, 'null\n{broken\n' + JSON.stringify(event(0, 'implement', 'start', { sessionId: 'a' })) + '\n');
  const child = spawn(process.execPath, ['-e', '']);
  const pid = child.pid;
  await once(child, 'exit');
  assert.equal(pulse(file, 'FAKE-1', 'a', pid), false);
  const last = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1));
  assert.equal(last.stage, 'heartbeat'); assert.equal(last.status, 'ok');
});

test('heartbeat consumes appended JSONL incrementally and rebuilds after truncation', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koutei-heartbeat-tail-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'FAKE-1.jsonl');
  fs.writeFileSync(file, JSON.stringify(event(0, 'implement', 'start', { sessionId: 'a', detail: 'initial' })) + '\n');
  assert.equal(pulse(file, 'FAKE-1', 'a', process.pid), true);
  const next = Buffer.from(JSON.stringify(event(1, 'review', 'start', { sessionId: 'b', detail: 'café' })) + '\n');
  fs.appendFileSync(file, next.subarray(0, next.length - 2));
  assert.equal(pulse(file, 'FAKE-1', 'a', process.pid), true);
  fs.appendFileSync(file, next.subarray(next.length - 2));
  assert.equal(pulse(file, 'FAKE-1', 'a', process.pid), false);
  fs.writeFileSync(file, JSON.stringify(event(2, 'implement', 'start', { sessionId: 'a' })) + '\n');
  assert.equal(pulse(file, 'FAKE-1', 'a', process.pid), true);
});
