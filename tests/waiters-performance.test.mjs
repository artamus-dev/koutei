import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const waiters = path.resolve('skills/ticket/scripts/waiters.mjs');
const BASH = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
// MSYS pids from `$!` are only meaningful to MSYS tools.
const alive = pid => spawnSync(BASH, ['-c', `kill -0 ${pid}`], { windowsHide: true }).status === 0;
const keyFor = ticket => createHash('sha256').update(ticket).digest('hex');

// gh is the only thing wait-pr.sh needs to leave the loop: a failing gh yields exit 1 ("needs"), a sleeping gh models a stuck poll.
function setup(t, ghBody, extraEnv = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'koutei-waiters-'));
  const bin = path.join(root, 'bin'), home = path.join(root, 'home'), cwd = path.join(root, 'cwd');
  for (const d of [bin, home, cwd]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\n${ghBody}\n`, { mode: 0o755 });
  const env = { ...process.env, KOUTEI_HOME: home, KOUTEI_BASH: BASH, CHAT_PROVIDER: 'stdout', PATH: `${bin}${path.delimiter}${process.env.PATH}`, ...extraEnv };
  const ctx = { root, home, cwd, env, dir: path.join(home, 'waiters'), history: path.join(home, 'waiters', 'history') };
  ctx.run = (...args) => spawnSync(process.execPath, [waiters, ...args], { cwd, env, encoding: 'utf8', timeout: 20000 });
  t.after(async () => {
    for (const name of fs.existsSync(ctx.dir) ? fs.readdirSync(ctx.dir).filter(n => n.endsWith('.lock')) : []) {
      try { process.kill(Number(fs.readFileSync(path.join(ctx.dir, name, 'pid'), 'utf8')), 'SIGKILL'); } catch {}
    }
    await delay(200);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  });
  return ctx;
}

async function until(check, what, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await delay(50)) { const value = check(); if (value) return value; }
  assert.fail(`timed out waiting for ${what}`);
}

const historyOf = (ctx, ticket) => fs.existsSync(ctx.history) ? fs.readdirSync(ctx.history).filter(n => n.startsWith(`${keyFor(ticket)}.`)) : [];
const settled = (ctx, ticket, count) => () => historyOf(ctx, ticket).length >= count && !fs.existsSync(path.join(ctx.dir, `${keyFor(ticket)}.json.lock`));

test('terminal jobs move to history, stay queryable, and later starts keep earlier results', async t => {
  const ctx = setup(t, 'exit 1');
  const key = keyFor('T-1'), active = path.join(ctx.dir, `${key}.json`);
  const started = ctx.run('start', 'T-1', 'pr', '7');
  assert.equal(started.status, 0, started.stderr);
  assert.equal(started.stdout.trim(), active);
  await until(settled(ctx, 'T-1', 1), 'first terminal job');
  assert.equal(fs.existsSync(active), false, 'terminal job must leave the resume scan');
  assert.match(fs.readFileSync(path.join(ctx.dir, `${key}.log`), 'utf8'), /T-1: pr needs/, 'notification output is logged');

  const resumed = ctx.run('resume');
  assert.equal(resumed.stdout.trim(), '', 'resume does not read or relaunch finished jobs');
  const [job] = ctx.run('status', 'T-1').stdout.trim().split('\n').map(JSON.parse);
  assert.equal(job.state, 'needs');
  assert.equal(job.exitCode, 1);

  assert.equal(ctx.run('start', 'T-1', 'pr', '8').status, 0);
  await until(settled(ctx, 'T-1', 2), 'second terminal job');
  const all = ctx.run('status').stdout.trim().split('\n').map(JSON.parse);
  assert.deepEqual(all.map(j => j.target), ['7', '8']);
});

test('resume lazily migrates legacy terminal job files without launching workers', t => {
  const ctx = setup(t, 'exit 1');
  fs.mkdirSync(ctx.dir, { recursive: true });
  const legacy = { ticket: 'OLD-1', cwd: ctx.cwd, kind: 'pr', target: '3', flags: [], env: {}, state: 'complete', exitCode: 0, result: 'merged' };
  const file = path.join(ctx.dir, `${keyFor('OLD-1')}.json`);
  fs.writeFileSync(file, JSON.stringify(legacy));
  assert.equal(ctx.run('resume').stdout.trim(), '');
  assert.equal(fs.existsSync(file), false);
  assert.equal(historyOf(ctx, 'OLD-1').length, 1);
  assert.deepEqual(JSON.parse(ctx.run('status', 'OLD-1').stdout.trim()), legacy);
  assert.equal(fs.existsSync(`${file.slice(0, -5)}.log`), false, 'no worker was launched');
});

test('logs are rotated at the cap instead of growing without bound', async t => {
  const ctx = setup(t, 'exit 1');
  fs.mkdirSync(ctx.dir, { recursive: true });
  const log = path.join(ctx.dir, `${keyFor('LOG-1')}.log`);
  fs.writeFileSync(log, 'x'.repeat(2 << 20));
  assert.equal(ctx.run('start', 'LOG-1', 'pr', '7').status, 0);
  await until(settled(ctx, 'LOG-1', 1), 'terminal job');
  assert.equal(fs.statSync(`${log}.1`).size, 2 << 20);
  assert(fs.statSync(log).size < 1 << 20);
});

test('a stalled notification is stopped at its deadline and the result is still recorded', async t => {
  const server = http.createServer(() => {});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const ctx = setup(t, 'exit 1', { CHAT_PROVIDER: 'slack-webhook', SLACK_WEBHOOK_URL: `http://127.0.0.1:${server.address().port}/hook`, KOUTEI_NOTIFY_TIMEOUT_MS: '500' });
  assert.equal(ctx.run('start', 'N-1', 'pr', '7').status, 0);
  await until(settled(ctx, 'N-1', 1), 'terminal job despite stalled chat');
  await until(() => /Notification pending: .*timed out/.test(fs.readFileSync(path.join(ctx.dir, `${keyFor('N-1')}.log`), 'utf8')), 'timeout note in log');
  assert.equal(JSON.parse(ctx.run('status', 'N-1').stdout.trim()).state, 'needs');
});

// Windows turns process.kill(pid, 'SIGTERM') into an unconditional kill, so there the worker's own handler is driven
// by a preload that emits SIGTERM once the wait child tree exists.
test('SIGTERM stops the wait child tree, keeps the job pending and releases only its own lock', async t => {
  const ctx = setup(t, 'sleep 300 &\necho $! > "$CHILD_PID_FILE"\nwait', { CHILD_PID_FILE: '' });
  const pidFile = path.join(ctx.root, 'child.pid');
  ctx.env.CHILD_PID_FILE = pidFile;
  if (process.platform === 'win32') {
    const preload = path.join(ctx.root, 'emit-sigterm.mjs');
    fs.writeFileSync(preload, `import fs from 'node:fs';
if (process.argv[2] === 'worker') {
  const timer = setInterval(() => { if (fs.existsSync(process.env.CHILD_PID_FILE)) { clearInterval(timer); process.emit('SIGTERM'); } }, 100);
  timer.unref();
}
`);
    ctx.env.NODE_OPTIONS = `--import ${pathToFileURL(preload).href}`;
  }
  const key = keyFor('S-1'), file = path.join(ctx.dir, `${key}.json`), lock = `${file}.lock`;
  assert.equal(ctx.run('start', 'S-1', 'pr', '7').status, 0);
  const child = Number(await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim(), 'wait child'));
  const worker = Number(fs.readFileSync(path.join(lock, 'pid'), 'utf8'));
  if (process.platform !== 'win32') process.kill(worker, 'SIGTERM');
  try {
    await until(() => !fs.existsSync(lock), 'lock release');
    await until(() => { try { process.kill(worker, 0); } catch { return true; } }, 'worker exit');
    assert.equal(alive(child), false, 'wait child tree is gone');
  } finally {
    if (alive(child)) spawnSync(BASH, ['-c', `kill -9 ${child}`], { windowsHide: true });
  }
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).state, 'pending');
  assert.match(fs.readFileSync(path.join(ctx.dir, `${key}.log`), 'utf8'), /stays pending/);
  assert.equal(historyOf(ctx, 'S-1').length, 0);
});
