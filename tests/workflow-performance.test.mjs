import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { staging } from '../skills/ticket/scripts/staging.mjs';
import { pulse } from '../skills/ticket/scripts/heartbeat.mjs';
import { upload } from '../skills/ticket/scripts/evidence.mjs';
import { post } from '../skills/ticket/scripts/chat.mjs';

const tmp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koutei-perf-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const ev = (stage, extra = {}) => JSON.stringify({ ts: '2026-01-01T00:00:00Z', ticket: 'T-1', stage, status: 'start', ...extra }) + '\n';

test('staging projects API payloads and reuses comparison across polls with a shared cache', () => {
  const calls = [];
  let head = 'h1';
  const api = (endpoint, pages, jq) => {
    calls.push({ endpoint, jq });
    if (endpoint.endsWith('/acme/app')) return { default_branch: 'main' };
    if (endpoint.endsWith('/commits/main')) return { sha: head };
    if (endpoint.includes('?per_page=100') && endpoint.includes('/compare/')) return [{ status: 'ahead', commits: ['d1', head] }];
    if (endpoint.includes('/compare/')) return { status: 'ahead' };
    return { check_runs: endpoint.includes('/d1/') ? [{ name: 'deploy', status: 'in_progress', conclusion: null }] : [] };
  };
  const cache = {};
  assert.equal(staging('acme/app', 'm', /deploy/i, api, cache).status, 'pending');
  const first = calls.filter(c => c.endpoint.includes('/compare/')).length;
  assert.equal(first, 2);
  assert(calls.every(c => c.jq), 'every call carries a projection');
  assert.equal(staging('acme/app', 'm', /deploy/i, api, cache).status, 'pending');
  assert.equal(calls.filter(c => c.endpoint.includes('/compare/')).length, first, 'unchanged head reuses compare and ancestry');
  assert(calls.filter(c => c.endpoint.includes('/commits/d1/check-runs')).length === 2, 'check runs stay fresh');
  head = 'h2';
  staging('acme/app', 'm', /deploy/i, api, cache);
  assert(calls.filter(c => c.endpoint.includes('/compare/')).length > first, 'new head recomputes comparison');
  assert.equal(staging('acme/app', 'other', /deploy/i, api, cache).status, 'pending');
  assert.equal(cache.sha, 'other');
});

test('heartbeat ignores other tickets and detects a larger same-inode rewrite', t => {
  const file = path.join(tmp(t), 'T-1.jsonl');
  fs.writeFileSync(file, ev('implement', { sessionId: 'a' }) + JSON.stringify({ ticket: 'T-2', stage: 'implement', sessionId: 'z' }) + '\n');
  assert.equal(pulse(file, 'T-1', 'a', process.pid), true);
  assert.equal(pulse(file, 'T-1', 'z', process.pid), false);
  const fd = fs.openSync(file, 'r+');
  fs.ftruncateSync(fd, 0);
  fs.writeSync(fd, ev('implement', { sessionId: 'b', detail: 'x'.repeat(2000) }));
  fs.closeSync(fd);
  assert.equal(pulse(file, 'T-1', 'a', process.pid), false);
  assert.equal(pulse(file, 'T-1', 'b', process.pid), true);
});

test('heartbeat detects prefix rewrites with an unchanged inode, length and suffix', t => {
  for (const append of [false, true]) {
    const file = path.join(tmp(t), 'T-1.jsonl');
    fs.writeFileSync(file, ev('implement', { sessionId: 'a' }) + ev('heartbeat', { sessionId: 'a' }).repeat(3));
    assert.equal(pulse(file, 'T-1', 'a', process.pid), true);
    const before = fs.readFileSync(file, 'utf8');
    const stat = fs.statSync(file);
    const rewrite = before.replace('"sessionId":"a"', '"sessionId":"b"');
    assert.equal(rewrite.length, before.length);
    assert.equal(rewrite.slice(-64), before.slice(-64));
    fs.writeFileSync(file, rewrite + (append ? ev('heartbeat', { sessionId: 'a' }) : ''));
    assert.equal(fs.statSync(file).ino, stat.ino);
    assert.equal(pulse(file, 'T-1', 'a', process.pid), false);
    assert.equal(pulse(file, 'T-1', 'b', process.pid), true);

    const current = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, current.replace('"stage":"implement","status":"start"', '"stage":"done","status":"ok"        '));
    assert.equal(fs.statSync(file).size, Buffer.byteLength(current));
    assert.equal(pulse(file, 'T-1', 'b', process.pid), false);
  }
});

test('heartbeat verifies old bytes with bounded reads but parses only appended JSON', t => {
  const file = path.join(tmp(t), 'T-1.jsonl');
  fs.writeFileSync(file, ev('implement', { sessionId: 'a' }) + ev('heartbeat', { sessionId: 'a' }).repeat(2000));
  assert.equal(pulse(file, 'T-1', 'a', process.pid), true);
  fs.appendFileSync(file, ev('review'));
  const parse = JSON.parse, read = fs.readSync;
  let parsed = 0, largestRead = 0;
  t.mock.method(JSON, 'parse', (...args) => { parsed++; return parse(...args); });
  t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) => { largestRead = Math.max(largestRead, length); return read(fd, buffer, offset, length, position); });
  assert.equal(pulse(file, 'T-1', 'a', process.pid), true);
  assert.equal(parsed, 2, 'only the previous pulse and appended workflow are parsed');
  assert(largestRead <= 64 * 1024, `read allocated ${largestRead} bytes`);
});

test('heartbeat cache releases consumed history buffers', t => {
  const file = path.join(tmp(t), 'T-1.jsonl');
  fs.writeFileSync(file, ev('implement', { sessionId: 'a', detail: 'x'.repeat(8 * 1024 * 1024) }) + ev('review'));
  const module = new URL('../skills/ticket/scripts/heartbeat.mjs', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', `
    import { pulse } from ${JSON.stringify(module)};
    global.gc();
    const before = process.memoryUsage().arrayBuffers;
    pulse(process.argv[1], 'T-1', 'a', process.pid);
    await new Promise(resolve => setImmediate(resolve));
    global.gc();
    console.log(process.memoryUsage().arrayBuffers - before);
  `, file], { encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 0, result.stderr);
  assert(Number(result.stdout.trim()) < 1024 * 1024, `retained ${result.stdout.trim()} bytes for a consumed history`);
});

test('heartbeat never appends inside a large unfinished event', t => {
  const file = path.join(tmp(t), 'T-1.jsonl');
  fs.writeFileSync(file, ev('implement', { sessionId: 'a' }));
  pulse(file, 'T-1', 'a', process.pid);
  const next = ev('review', { sessionId: 'b', detail: 'x'.repeat(1024 * 1024 + 1) });
  fs.appendFileSync(file, next.slice(0, -3));
  const size = fs.statSync(file).size;
  assert.equal(pulse(file, 'T-1', 'a', process.pid), true);
  assert.equal(fs.statSync(file).size, size);
  fs.appendFileSync(file, next.slice(-3));
  assert.equal(pulse(file, 'T-1', 'b', process.pid), true);
});

test('evidence rejects oversized files by stat before reading them', t => {
  process.env.KOUTEI_EVIDENCE_UPLOAD = '1';
  t.after(() => { delete process.env.KOUTEI_EVIDENCE_UPLOAD; });
  const file = path.join(tmp(t), 'big.png');
  fs.closeSync(fs.openSync(file, 'w')); fs.truncateSync(file, 20 * 1024 * 1024 + 1);
  const read = fs.readFileSync; let readBig = false;
  t.mock.method(fs, 'readFileSync', (p, ...rest) => { if (p === file) readBig = true; return read(p, ...rest); });
  const run = args => { assert.equal(args[0], 'repo'); return JSON.stringify({ isPrivate: true, nameWithOwner: 'a/b' }); };
  assert.throws(() => upload([file], run), /20 MiB/);
  assert.equal(readBig, false);
});

test('chat timeout covers the response body and cancels unused bodies', async t => {
  const env = { CHAT_PROVIDER: 'slack-webhook', SLACK_WEBHOOK_URL: 'http://x.test/hook' };
  let cancelled = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert(init.signal instanceof AbortSignal);
    return { ok: true, status: 200, body: { cancel: async () => { cancelled = true; } } };
  });
  assert.equal((await post('hi', { env })).provider, 'slack-webhook');
  assert.equal(cancelled, true);
  t.mock.method(globalThis, 'fetch', async (url, init) => ({ ok: false, status: 500, body: { cancel: async () => {} }, text: () => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))) }));
  const controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', ms => { assert.equal(ms, 30_000); return controller.signal; });
  const pending = post('hi', { env }).catch(e => e);
  await new Promise(resolve => setImmediate(resolve));
  controller.abort(new Error('test deadline'));
  assert.ok(await pending instanceof Error);
});

test('Slack failures without an error field preserve the HTTP status', async t => {
  t.mock.method(globalThis, 'fetch', async () => ({ status: 503, json: async () => ({ ok: false }), body: { cancel: async () => {} } }));
  await assert.rejects(post('hi', { env: { CHAT_PROVIDER: 'slack', SLACK_BOT_TOKEN: 'fake', SLACK_CHANNEL_ID: 'fake' } }), /slack chat.postMessage: 503/);
});
