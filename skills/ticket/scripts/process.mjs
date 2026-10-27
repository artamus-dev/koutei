import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const run = promisify(execFile);

// Git Bash (MSYS) re-parents exec'd children, so taskkill /T cannot reach them. They share the MSYS
// process group of a shell inside our tree, so find them there and kill by Windows pid.
async function msysOrphans(child, system32) {
  const shell = path.basename(child.spawnfile).toLowerCase();
  if (shell !== 'bash' && shell !== 'bash.exe') return [];
  const dirs = path.isAbsolute(child.spawnfile) ? [path.dirname(child.spawnfile)] : (process.env.PATH || '').split(path.delimiter);
  const ps = dirs.flatMap(dir => [path.join(dir, '..', 'usr', 'bin', 'ps.exe'), path.join(dir, 'ps.exe')]).find(existsSync);
  if (!ps) return [];
  try {
    const options = { encoding: 'utf8', windowsHide: true, timeout: 10000 };
    const [{ stdout: windows }, { stdout: msys }] = await Promise.all([
      run(path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }'], options),
      run(ps, ['-l'], options),
    ]);
    const parent = new Map(windows.split(/\r?\n/).map(line => line.trim().split(/\s+/).map(Number)).filter(pair => pair.length === 2 && pair.every(Number.isInteger)));
    const inTree = pid => { for (let seen = 0; pid && seen < 64; seen++, pid = parent.get(pid)) if (pid === child.pid) return true; return false; };
    const rows = msys.split(/\r?\n/).slice(1).map(line => line.trim().split(/\s+/).slice(0, 4).map(Number)).filter(row => row.length === 4 && row.every(Number.isInteger));
    const groups = new Set(rows.filter(([, , , winpid]) => inTree(winpid)).map(([, , group]) => group));
    return rows.filter(([, , group, winpid]) => groups.has(group) && winpid !== child.pid).map(([, , , winpid]) => winpid);
  } catch { return []; }
}

// POSIX callers must spawn with detached:true so only their own process group is stopped.
export async function stopTree(child) {
  if (!child.pid) return;
  const closed = child.exitCode !== null || child.signalCode !== null;
  const exit = closed ? Promise.resolve() : new Promise(resolve => child.once('close', resolve));
  if (process.platform === 'win32') {
    if (closed) {
      child.stdout?.destroy();
      child.stderr?.destroy();
      return;
    }
    const system32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
    const orphans = child.exitCode === null ? await msysOrphans(child, system32) : [];
    const killer = spawn(path.join(system32, 'taskkill.exe'), [...[child.pid, ...orphans].flatMap(pid => ['/PID', String(pid)]), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    await new Promise((resolve, reject) => {
      killer.once('error', reject);
      killer.once('close', () => resolve());
    });
    if (tags.has(child)) await reapTagged(child, tags.get(child));
    if (child.exitCode === null && child.signalCode === null) await Promise.race([exit, delay(2000)]);
    if (!child.stdout?.destroyed || !child.stderr?.destroyed) {
      child.stdout?.destroy();
      child.stderr?.destroy();
    }
  } else {
    const signal = name => {
      try { process.kill(-child.pid, name); return true; }
      catch (error) { if (error.code !== 'ESRCH') throw error; return false; }
    };
    if (!signal('SIGTERM')) return;
    await Promise.race([exit, delay(500)]);
    signal('SIGKILL');
  }
  await exit;
}

// Git Bash orphans escape both taskkill /T and MSYS process groups, so a Windows bash run carries a unique env
// tag. The tag is matched as an exact environ entry with builtins only (no per-PID spawn) and the owned
// processes are killed: by a supervising bash once the command exits, or by stopTree on timeout/abort.
const REAP = 'for d in /proc/[0-9]*; do while IFS= read -r -d "" e; do [ "$e" = "$t" ] && { [ "${d#/proc/}" = $$ ] || kill -9 "${d#/proc/}" 2>/dev/null; break; }; done 2>/dev/null < "$d/environ"; done';
const SUPERVISE = `t=KOUTEI_RUN=$KOUTEI_RUN; "$0" "$@"; rc=$?; ${REAP}; exit $rc`;
const tags = new WeakMap();

async function reapTagged(child, tag) {
  await new Promise(resolve => {
    const reaper = spawn(child.spawnfile, ['-c', `t=$0; ${REAP}`, `KOUTEI_RUN=${tag}`], { stdio: 'ignore', windowsHide: true, timeout: 10000 });
    reaper.once('error', resolve);
    reaper.once('close', resolve);
  });
}

export async function runChild(command, args, { timeout, signal, onStdout, onStderr, ...options } = {}) {
  signal?.throwIfAborted();
  const supervised = process.platform === 'win32' && /^bash(\.exe)?$/i.test(path.basename(command));
  const tag = supervised ? randomUUID() : undefined;
  const child = supervised
    ? spawn(command, ['-c', SUPERVISE, command, ...args], { stdio: 'ignore', ...options, env: { ...(options.env || process.env), KOUTEI_RUN: tag }, windowsHide: true })
    : spawn(command, args, { stdio: 'ignore', ...options, detached: process.platform !== 'win32', windowsHide: true });
  if (tag) tags.set(child, tag);
  let error, stopping;
  const completed = new Promise(resolve => {
    child.once('error', failure => { error ||= failure; });
    child.once('close', (status, exitSignal) => resolve({ status, signal: exitSignal }));
  });
  if (onStdout) child.stdout.on('data', onStdout);
  if (onStderr) child.stderr.on('data', onStderr);
  const stop = reason => {
    error ||= reason;
    stopping ||= stopTree(child).catch(failure => { error = failure; child.kill('SIGKILL'); });
  };
  const abort = () => stop(signal.reason);
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timer = timeout && setTimeout(() => stop(Object.assign(new Error(`${command} timed out`), { code: 'ETIMEDOUT' })), timeout);
  try {
    const result = await completed;
    await stopping;
    if (error) throw error;
    await stopTree(child);
    return result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
