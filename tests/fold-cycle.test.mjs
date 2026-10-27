import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, summarize } from '../dashboard/fold.js';

const at = minute => new Date(Date.parse('2026-01-01T00:00:00Z') + minute * 60000).toISOString();
const event = (minute, stage, status, extra = {}) => ({ ticket: 'A', ts: at(minute), stage, status, ...extra });
const stageStats = tickets => summarize(tickets).stages.find(stage => stage.key === 'review');

test('summarize measures completed visits separately across retries', () => {
  const ticket = fold([
    event(0, 'review', 'start'), event(1, 'review', 'ok'),
    event(2, 'implement', 'start'), event(102, 'implement', 'ok'),
    event(103, 'review', 'start'), event(104, 'review', 'ok'),
  ])[0];

  assert.deepEqual(stageStats([ticket]), { key: 'review', count: 2, median: 60000, p90: 60000 });
});

test('stage start resets when a completed stage is revisited', () => {
  const ticket = fold([
    event(0, 'review', 'start'), event(1, 'review', 'ok'),
    event(2, 'implement', 'start'), event(102, 'implement', 'ok'),
    event(103, 'review', 'start'),
  ])[0];

  assert.equal(ticket.stages.review.start, at(103));
  assert.equal(ticket.stages.review.events.length, 3);
  assert.deepEqual(stageStats([ticket]), { key: 'review', count: 1, median: 60000, p90: 60000 });
});

test('same-stage statuses and interleaved requests stay within one visit', () => {
  const ticket = fold([
    event(0, 'review', 'start'), event(1, 'review', 'wait'),
    event(2, 'request', 'needs', { detail: 'Question', data: { id: 'q', kind: 'answer' } }),
    event(4, 'request', 'ok', { data: { id: 'q' } }), event(5, 'review', 'ok'),
    event(6, 'implement', 'start'),
  ])[0];

  assert.deepEqual(stageStats([ticket]), { key: 'review', count: 1, median: 300000, p90: 300000 });
});

test('same-stage restarts preserve completed visits and ignore duplicate terminal snapshots', () => {
  const activeRetry = fold([
    event(0, 'review', 'start'), event(1, 'review', 'ok'), event(2, 'review', 'start'),
  ])[0];
  assert.deepEqual(stageStats([activeRetry]), { key: 'review', count: 1, median: 60000, p90: 60000 });

  const completedRetry = fold([
    event(0, 'review', 'start'), event(1, 'review', 'ok'), event(2, 'review', 'ok'),
    event(100, 'review', 'start'), event(100, 'review', 'wait'),
    event(101, 'review', 'ok'), event(102, 'review', 'ok'),
  ])[0];
  assert.deepEqual(stageStats([completedRetry]), { key: 'review', count: 2, median: 60000, p90: 60000 });

  assert.equal(completedRetry.stages.review.start, at(100), 'duplicate terminal events do not move the visit start');
});

test('active and skipped visits are excluded while zero-duration completion is retained', () => {
  const ticket = fold([
    event(0, 'review', 'start'), event(1, 'review', 'ok'),
    event(2, 'implement', 'start'), event(3, 'review', 'skip'),
    event(4, 'implement', 'start'), event(5, 'review', 'start'),
    event(5, 'review', 'ok'), event(6, 'implement', 'start'),
    event(7, 'review', 'start'),
  ])[0];

  assert.deepEqual(stageStats([ticket]), { key: 'review', count: 2, median: 30000, p90: 60000 });
});

test('summarize preserves stage-only ticket inputs', () => {
  const tickets = [0, 10, 20, 100].map(ms => ({ stages: { review: { start: at(0), end: new Date(Date.parse(at(0)) + ms).toISOString(), status: 'ok' } } }));
  tickets.push({ stages: { review: { start: at(0), end: null } } });
  tickets.push({ stages: { review: { start: at(0), end: at(1), status: 'skip' } } });

  assert.deepEqual(stageStats(tickets), { key: 'review', count: 4, median: 15, p90: 100 });
});

test('summarize reads each ticket event once regardless of stage count', () => {
  const events = [event(0, 'review', 'start'), event(1, 'review', 'ok'), event(2, 'implement', 'start'), event(3, 'implement', 'ok')];
  const ticket = fold(events)[0];
  let reads = 0;
  ticket.events = new Proxy(ticket.events, { get(target, key, receiver) { if (typeof key === 'string' && /^\d+$/.test(key)) reads++; return Reflect.get(target, key, receiver); } });
  summarize([ticket]);
  assert.equal(reads, events.length);
});
