import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runChild, stopTree } from '../skills/ticket/scripts/process.mjs';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

test('managed child streams output and preserves its exit status', async () => {
  let output = '';
  const result = await runChild(process.execPath, ['-e', 'process.stdout.write("result"); process.exitCode = 7'], {
    stdio: ['ignore', 'pipe', 'ignore'], onStdout: chunk => { output += chunk; },
  });
  assert.equal(result.status, 7);
  assert.equal(output, 'result');
});

test('managed child reports launch failure without waiting for a timeout', async () => {
  await assert.rejects(runChild('koutei-missing-executable', []), { code: 'ENOENT' });
});

test('POSIX cleanup finishes when the process-group leader already closed', { timeout: 2000 }, async t => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'linux' });
  t.after(() => Object.defineProperty(process, 'platform', platform));
  const signals = [];
  t.mock.method(process, 'kill', (pid, signal) => { signals.push([pid, signal]); return true; });
  const child = Object.assign(new EventEmitter(), { pid: 12345, exitCode: 0, signalCode: null });
  await stopTree(child);
  assert.deepEqual(signals, [[-12345, 'SIGTERM'], [-12345, 'SIGKILL']]);
});

// Allow signal delivery and init reaping, while rejecting descendants that remain live.
async function gone(pid) {
  for (let attempt = 0; attempt < 40; attempt++) {
    try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return true; throw error; }
    if (process.platform === 'linux') {
      try { if (fs.readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '')[0] === 'Z') return true; } catch {}
    }
    await delay(50);
  }
  return false;
}

test('descendant liveness accepts Linux zombies but rejects live processes', async t => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'linux' });
  t.after(() => Object.defineProperty(process, 'platform', platform));
  t.mock.method(process, 'kill', () => true);
  let state = 'Z';
  t.mock.method(fs, 'readFileSync', file => {
    assert.equal(file, '/proc/12345/stat');
    return `12345 (name with ) parentheses) ${state} 1 12345`;
  });
  assert.equal(await gone(12345), true);
  state = 'S';
  assert.equal(await gone(12345), false);
});

for (const mode of ['timeout', 'abort']) test(`managed ${mode} stops descendants before returning`, { timeout: 10000 }, async () => {
  const controller = new AbortController();
  let output = '', pid;
  const script = `
    const {spawn} = require('node:child_process');
    const child = spawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>{});setInterval(()=>{},1000)'], {stdio:'ignore', windowsHide:true});
    console.log(child.pid);
    setInterval(()=>{},1000);
  `;
  try {
    await assert.rejects(runChild(process.execPath, ['-e', script], {
      stdio: ['ignore', 'pipe', 'ignore'], timeout: mode === 'timeout' ? 500 : 5000, signal: controller.signal,
      onStdout: chunk => {
        output += chunk;
        if (output.includes('\n')) {
          pid = Number(output.trim());
          if (mode === 'abort') controller.abort(new Error('Test cancellation'));
        }
      },
    }), mode === 'timeout' ? { code: 'ETIMEDOUT' } : /Test cancellation/);
    assert.ok(Number.isInteger(pid) && pid > 0, 'descendant was started');
    assert.equal(await gone(pid), true, 'descendant is gone');
  } finally {
    if (pid) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  }
});

const BASH = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
// MSYS pids from `$!` are only meaningful to MSYS tools, so liveness and cleanup go through bash itself.
const alive = pid => spawnSync(BASH, ['-c', `kill -0 ${pid}`], { windowsHide: true }).status === 0;
const bashAvailable = spawnSync(BASH, ['-c', 'exit 0'], { windowsHide: true }).status === 0;

for (const mode of ['timeout', 'abort']) test(`managed ${mode} stops a shell's sleeping background descendant`, { timeout: 20000, skip: !bashAvailable }, async () => {
  const controller = new AbortController();
  let output = '', pid;
  try {
    await assert.rejects(runChild(BASH, ['-c', 'sleep 300 & echo $!; wait'], {
      stdio: ['ignore', 'pipe', 'pipe'], timeout: mode === 'timeout' ? 1500 : 0, signal: controller.signal,
      onStdout: chunk => {
        output += chunk;
        if (output.includes('\n') && !pid) {
          pid = Number(output.trim());
          if (mode === 'abort') setTimeout(() => controller.abort(new Error('Test cancellation')), 200);
        }
      },
    }), mode === 'timeout' ? { code: 'ETIMEDOUT' } : /Test cancellation/);
    assert.ok(Number.isInteger(pid) && pid > 0, 'descendant was started');
    assert.equal(alive(pid), false, 'sleeping descendant is gone');
  } finally {
    if (pid && alive(pid)) spawnSync(BASH, ['-c', `kill -9 ${pid}`], { windowsHide: true });
  }
});

const windowsBash = { skip: process.platform !== 'win32' || !bashAvailable, timeout: 20000 };
const pidOf = onPid => { let output = ''; return chunk => { output += chunk; if (output.includes('\n')) onPid(Number(output.trim())); }; };

test('Windows bash cleans a background child left after the wrapper exits and keeps argv, env and exit code', windowsBash, async () => {
  let pid, out = '';
  const started = Date.now();
  try {
    const result = await runChild(BASH, ['-c', 'sleep 300 & echo $!; echo "$1|$KEEP" >&2; exit 5', 'bash', 'a b'], {
      env: { ...process.env, KEEP: 'env' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
      onStdout: pidOf(value => { pid = value; }), onStderr: chunk => { out += chunk; },
    });
    assert.equal(result.status, 5);
    assert.equal(out.trim(), 'a b|env');
    assert.ok(Date.now() - started < 10000, 'settles without waiting for the sleeper');
    assert.ok(Number.isInteger(pid) && pid > 0, 'background descendant was started');
    assert.equal(alive(pid), false, 'sleeping descendant is gone');
  } finally {
    if (pid && alive(pid)) spawnSync(BASH, ['-c', `kill -9 ${pid}`], { windowsHide: true });
  }
});

test('Windows abort stops a background child once the wrapper exited first', windowsBash, async () => {
  const controller = new AbortController();
  let pid;
  try {
    await assert.rejects(runChild(BASH, ['-c', 'sleep 300 & echo $!'], {
      stdio: ['ignore', 'pipe', 'pipe'], signal: controller.signal,
      onStdout: pidOf(value => { pid = value; controller.abort(new Error('Test cancellation')); }),
    }), /Test cancellation/);
    assert.ok(Number.isInteger(pid) && pid > 0, 'background descendant was started');
    assert.equal(alive(pid), false, 'sleeping descendant is gone');
  } finally {
    if (pid && alive(pid)) spawnSync(BASH, ['-c', `kill -9 ${pid}`], { windowsHide: true });
  }
});

test('Windows timeout stops a background child that outlives its wrapper', windowsBash, async () => {
  let pid;
  try {
    await assert.rejects(runChild(BASH, ['-c', 'sleep 300 & echo $!; sleep 0.3; exit 0'], {
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 100, onStdout: pidOf(value => { pid = value; }),
    }), { code: 'ETIMEDOUT' });
    assert.equal(alive(pid), false, 'sleeping descendant is gone');
  } finally {
    if (pid && alive(pid)) spawnSync(BASH, ['-c', `kill -9 ${pid}`], { windowsHide: true });
  }
});

test('Windows bash cleanup leaves unrelated background processes alone', windowsBash, async () => {
  const bystander = spawnSync(BASH, ['-c', 'sleep 300 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8', windowsHide: true });
  const other = Number(bystander.stdout.trim());
  let pid;
  try {
    await runChild(BASH, ['-c', 'sleep 300 & echo $!'], { stdio: ['ignore', 'pipe', 'pipe'], onStdout: pidOf(value => { pid = value; }) });
    assert.equal(alive(pid), false, 'owned descendant is gone');
    assert.equal(alive(other), true, 'unrelated process survives');
  } finally {
    for (const value of [pid, other]) if (value && alive(value)) spawnSync(BASH, ['-c', `kill -9 ${value}`], { windowsHide: true });
  }
});

for (const mode of ['timeout', 'abort']) test(`Windows ${mode} reaps a re-parented background child while the wrapper still runs`, windowsBash, async () => {
  const controller = new AbortController();
  let pid;
  try {
    await assert.rejects(runChild(BASH, ['-c', '(sleep 300 & echo $!); sleep 60'], {
      stdio: ['ignore', 'pipe', 'pipe'], timeout: mode === 'timeout' ? 1500 : 0, signal: controller.signal,
      onStdout: pidOf(value => { pid = value; if (mode === 'abort') setTimeout(() => controller.abort(new Error('Test cancellation')), 300); }),
    }), mode === 'timeout' ? { code: 'ETIMEDOUT' } : /Test cancellation/);
    assert.ok(Number.isInteger(pid) && pid > 0, 'background descendant was started');
    assert.equal(alive(pid), false, 'sleeping descendant is gone');
  } finally {
    if (pid && alive(pid)) spawnSync(BASH, ['-c', `kill -9 ${pid}`], { windowsHide: true });
  }
});
