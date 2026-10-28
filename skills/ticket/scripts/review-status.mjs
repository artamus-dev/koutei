#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import { runChild } from './process.mjs';

const MAX_LINE = 1024 * 1024;
const tail = (value, chunk, limit = 8192) => (value + chunk.toString()).slice(-limit);
const transportFailure = text => /WebSocket.*(?:closed|fail)|TRPCWebSocketClosedError|Connection failed|ECONNRESET|ENOTFOUND|ETIMEDOUT/i.test(text);

function commandLine() {
  if (process.platform !== 'win32') return ['coderabbit'];
  const bash = process.env.E2E_BASH || ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'].find(file => fs.existsSync(file)) || 'bash';
  return [bash, '-c', 'exec "$@"', 'coderabbit', 'coderabbit'];
}

export async function reviewStatus({ out, base, baseCommit, deep = false, includeUntracked = false, diagnose = false, command = commandLine(), timeout = 40 * 60_000, run = runChild, cwd = process.cwd(), env = process.env }) {
  if (!out || !Array.isArray(command) || !command.length || command.some(arg => typeof arg !== 'string' || !arg)) throw new Error('Output directory and command are required');
  if (!diagnose && (Boolean(base) === Boolean(baseCommit))) throw new Error('Choose exactly one of --base or --base-commit');
  if (!Number.isSafeInteger(timeout) || timeout <= 0) throw new Error('Timeout must be positive milliseconds');
  out = path.resolve(out);
  fs.mkdirSync(out, { recursive: true });
  const file = name => path.join(out, name);
  const status = { version: 1, startedAt: new Date().toISOString(), phase: 'preflight', authentication: 'not-tested', transport: 'not-tested', complete: false, provisionalFindings: 0, finalFindings: null, scope: diagnose ? null : { base: base || null, baseCommit: baseCommit || null, deep, includeUntracked } };
  const save = () => {
    const temp = file(`coderabbit-status.${randomUUID()}.tmp`);
    fs.writeFileSync(temp, JSON.stringify(status, null, 2) + '\n');
    fs.renameSync(temp, file('coderabbit-status.json'));
  };
  const finish = (error) => {
    if (error) { status.phase = 'incomplete'; status.error = String(error).slice(-8192); }
    status.finishedAt = new Date().toISOString();
    save();
    return status;
  };
  const execute = (args, options = {}) => run(command[0], [...command.slice(1), ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], timeout, ...options });
  for (const stale of ['coderabbit.jsonl', 'coderabbit.err', 'coderabbit-findings.provisional.jsonl']) fs.rmSync(file(stale), { force: true });
  fs.writeFileSync(file('coderabbit-findings.jsonl'), '');
  save();
  try {
    let help = '', auth = '', diagnostics = '';
    const preflight = { timeout: Math.min(timeout, 30_000), onStderr: chunk => { diagnostics = tail(diagnostics, chunk); } };
    const supported = await execute(['review', '--help'], { ...preflight, onStdout: chunk => { help = tail(help, chunk, 128 * 1024); } });
    status.deepSupported = /--deep\b/.test(help);
    if (supported.status !== 0 || !/--agent\b/.test(help) || deep && !status.deepSupported) return finish(`Required CodeRabbit review mode is unavailable: ${diagnostics || `exit ${supported.status}`}`);
    const login = await execute(['auth', 'status', '--agent'], { ...preflight, onStdout: chunk => { auth = tail(auth, chunk, 128 * 1024); } });
    let authenticated = false;
    for (const line of auth.split(/\r?\n/)) {
      try { if (JSON.parse(line).authenticated === true) authenticated = true; } catch {}
    }
    status.authentication = login.status === 0 && authenticated ? 'authenticated' : 'failed';
    if (status.authentication !== 'authenticated') return finish(`CodeRabbit authentication failed: ${diagnostics || `exit ${login.status}`}`);
    if (diagnose) { status.phase = 'ready'; return finish(); }

    status.phase = 'reviewing';
    status.transport = 'unknown';
    save();
    const raw = fs.openSync(file('coderabbit.jsonl'), 'w');
    const errors = fs.openSync(file('coderabbit.err'), 'w');
    const provisional = fs.openSync(file('coderabbit-findings.provisional.jsonl'), 'w');
    const decoder = new StringDecoder('utf8');
    let pending = '', streamError = '', errorText = '', completed = false, reuse = false, oversized = false;
    const consume = line => {
      if (line.includes('No fresh detailed file review')) reuse = true;
      try {
        const event = JSON.parse(line);
        if (event.type === 'finding') { status.provisionalFindings++; fs.writeSync(provisional, line + '\n'); }
        if (event.type === 'complete') { completed = event.outcome === 'completed'; status.outcome = event.outcome; }
        if (event.type === 'error') streamError = JSON.stringify(event).slice(-8192);
      } catch {}
    };
    let result;
    try {
      const args = ['review', '--agent', ...(deep ? ['--deep'] : []), ...(includeUntracked ? ['--include-untracked'] : []), ...(base ? ['--base', base] : ['--base-commit', baseCommit])];
      result = await execute(args, {
        onStdout: chunk => {
          fs.writeSync(raw, chunk);
          pending += decoder.write(chunk);
          let end;
          while ((end = pending.indexOf('\n')) !== -1) {
            const line = pending.slice(0, end);
            if (oversized || line.length > MAX_LINE) streamError = 'CodeRabbit event exceeded 1 MiB; inspect the raw log';
            else consume(line);
            pending = pending.slice(end + 1);
            oversized = false;
          }
          if (pending.length > MAX_LINE) { pending = ''; oversized = true; }
        },
        onStderr: chunk => { fs.writeSync(errors, chunk); errorText = tail(errorText, chunk); },
      });
      pending += decoder.end();
      if (pending) consume(pending);
      if (oversized) streamError = 'CodeRabbit event exceeded 1 MiB; inspect the raw log';
    } finally { fs.closeSync(raw); fs.closeSync(errors); fs.closeSync(provisional); }
    status.exitCode = result.status;
    if (transportFailure(errorText + streamError)) status.transport = 'failed';
    if (result.status !== 0 || !completed || streamError) return finish(errorText || streamError || `CodeRabbit exited ${result.status} without a successful completion event`);
    status.transport = 'completed';
    if (reuse) {
      const stored = fs.openSync(file('coderabbit-findings.provisional.jsonl'), 'a');
      let recovered;
      try { recovered = await execute(['review', 'findings'], { onStdout: chunk => fs.writeSync(stored, chunk), onStderr: chunk => { errorText = tail(errorText, chunk); } }); }
      finally { fs.closeSync(stored); }
      if (recovered.status !== 0) return finish(`Stored CodeRabbit findings could not be recovered: ${errorText || recovered.status}`);
      status.reusedStoredFindings = true;
    }
    fs.copyFileSync(file('coderabbit-findings.provisional.jsonl'), file('coderabbit-findings.jsonl'));
    status.complete = true;
    status.finalFindings = reuse ? null : status.provisionalFindings;
    status.phase = 'complete';
    return finish();
  } catch (error) {
    if (transportFailure(error.message)) status.transport = 'failed';
    return finish(error.message);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [action, ...args] = process.argv.slice(2);
    if (!['run', 'diagnose'].includes(action)) throw new Error('Usage: review-status.mjs run|diagnose --out DIR [--base REF | --base-commit SHA] [--deep] [--include-untracked]');
    const options = { diagnose: action === 'diagnose' };
    const values = { '--out': 'out', '--base': 'base', '--base-commit': 'baseCommit', '--timeout-ms': 'timeout' };
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === '--deep') options.deep = true;
      else if (arg === '--include-untracked') options.includeUntracked = true;
      else if (Object.hasOwn(values, arg) && args[i + 1] && !args[i + 1].startsWith('--')) options[values[arg]] = arg === '--timeout-ms' ? Number(args[++i]) : args[++i];
      else throw new Error(`Unknown or incomplete option: ${arg}`);
    }
    const status = await reviewStatus(options);
    console.log(JSON.stringify(status));
    process.exitCode = status.complete || options.diagnose && status.phase === 'ready' ? 0 : 2;
  } catch (error) { console.error(error.message); process.exitCode = 2; }
}
