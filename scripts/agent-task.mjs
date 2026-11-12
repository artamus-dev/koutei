#!/usr/bin/env node
// Delegated-task receipts: `begin` snapshots owned files before a T3 delegation, `record` stores the
// terminal MCP result (and the partial edits it left), `show` reads receipts back. Self-contained, node-only;
// installable flat as ~/.agents/tools/agent-task.mjs. See docs/agent-task.md.
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_INPUT = 1 << 20;
const MAX_SUMMARY = 500;
const MAX_SCAN = 8000;
const OPEN = ['queued', 'running', 'waiting'];
const DONE = ['failed', 'completed', 'cancelled', 'interrupted'];
const MAX_TASK_ID = 4096;
const LOCK_WAIT_MS = Number(process.env.AGENT_TASK_LOCK_WAIT_MS) || 10000;
// Only phrases actually observed from terminal provider failures; anything else is an ordinary failure.
const QUOTA_PHRASES = ["you've hit your usage limit", "you've hit your session limit", "you've hit your 5-hour limit", 'claude api rate limit reached', 'selected model is at capacity', 'insufficient_quota'];
const FLAGS = {
  begin: ['session', 'id', 'provider', 'model', 'paths', 'handoff'],
  record: ['session', 'id', 'provider', 'model', 'handoff', 'trace', 'reset-at'],
  show: ['session', 'id'],
};

class Fail extends Error {
  constructor(message, code = 1) { super(message); this.code = code; }
}
const fail = (message, code) => { throw new Fail(message, code); };
const sha = (data) => createHash('sha256').update(data).digest('hex');
const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

function ident(value, label) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value) || value.includes('..')) fail(`Invalid ${label}`);
  return value;
}
function label(value, what) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,99}$/.test(value) || value.includes('..')) fail(`Invalid ${what}`);
  return value;
}
// T3 task ids are opaque (e.g. "node:delegated-task:command%3Amcp%3A<uuid>%3A..."): bound them, never use them as paths.
function taskIdOf(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_TASK_ID || /[\u0000-\u001f\u007f]/.test(value)) fail('Invalid taskId in result');
  return value;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!FLAGS[command]) fail('Usage: agent-task.mjs begin|record|show --session <uuid> [--id <id>] ...');
  const out = { command };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const key = arg.startsWith('--') ? arg.slice(2) : '';
    if (!FLAGS[command].includes(key)) fail(`Unknown argument: ${arg}`);
    if (rest[i + 1] === undefined || rest[i + 1].startsWith('--')) fail(`Expected a value after ${arg}`);
    const value = rest[++i];
    if (key === 'paths') out.paths = [...(out.paths ?? []), ...value.split(',')];
    else if (key in out) fail(`Duplicate argument: ${arg}`);
    else out[key] = value;
  }
  return out;
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : null;
}
function context(session) {
  const cwd = fs.realpathSync(process.cwd());
  const top = git(['rev-parse', '--show-toplevel'], cwd);
  let ctx;
  if (!top) {
    ctx = { root: cwd, branch: null, head: null, meta: path.join(os.homedir(), '.agents') };
  } else {
    const root = fs.realpathSync(top);
    if (!same(root, cwd)) fail(`Run from the worktree root: ${root}`);
    const gitDir = path.resolve(root, git(['rev-parse', '--path-format=absolute', '--git-dir'], root));
    ctx = { root, branch: git(['branch', '--show-current'], root), head: git(['rev-parse', 'HEAD'], root), meta: gitDir };
  }
  ctx.dir = path.join(ctx.meta, 'agent-tasks', session);
  return ctx;
}

function cleanRel(p) {
  const n = String(p).replaceAll('\\', '/');
  const parts = n.split('/');
  if (!n || n.includes('\0') || n.startsWith('/') || /^[A-Za-z]:/.test(n)
    || parts.some((x) => x === '' || x === '.' || x === '..' || x.toLowerCase() === '.git')) fail(`Unsafe path: ${p}`);
  return n;
}
// Hash of a regular file inside root, null when absent. Symlinks and non-files anywhere on the way are rejected.
function hashOwned(root, rel) {
  let cur = root;
  const parts = rel.split('/');
  for (const [i, part] of parts.entries()) {
    cur = path.join(cur, part);
    let st;
    try { st = fs.lstatSync(cur); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    if (st.isSymbolicLink() || (i === parts.length - 1 ? !st.isFile() : !st.isDirectory())) fail(`Unsafe path: ${rel}`);
  }
  return sha(fs.readFileSync(cur));
}
function parsePaths(list) {
  if (!list?.length) fail('--paths is required (owned files, repo-relative)');
  const clean = [...new Set(list.map(cleanRel))].sort();
  if (clean.length > 200) fail('Too many --paths');
  return clean;
}
function readHandoff(p) {
  if (!path.isAbsolute(p)) fail('--handoff must be an absolute path');
  let st;
  try { st = fs.lstatSync(p); } catch { fail('--handoff does not exist'); }
  if (!st.isFile()) fail('--handoff must be a regular file');
  return { path: path.resolve(p), sha256: sha(fs.readFileSync(p)) };
}

const handoffHash = (p) => { try { return sha(fs.readFileSync(p)); } catch { return null; } };

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return null;
    return fail(`Corrupt state file: ${file}`);
  }
}
function atomicWrite(file, content, exclusive = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, content, { flag: 'wx' });
  try {
    if (exclusive) { fs.linkSync(temp, file); fs.rmSync(temp); } else fs.renameSync(temp, file);
  } catch (e) { fs.rmSync(temp, { force: true }); throw e; }
}
// A held lock is never removed by anyone but its creator; after the bounded wait we fail closed and name it.
function withLock(dir, name, fn) {
  const lock = path.join(dir, 'locks', `${name}.lock`);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const end = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (Date.now() > end) fail(`Lock still held: ${lock} (left in place; remove it only if no agent-task process is running)`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try { return fn(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}

const receiptFile = (ctx, id) => path.join(ctx.dir, 'tasks', `${id}.json`);
const quotaKey = (provider, model) => sha(`${provider}\0${model}`).slice(0, 32);
const quotaFile = (ctx, provider, model) => path.join(ctx.dir, 'quota', `${quotaKey(provider, model)}.json`);
const quotaActive = (quota) => quota && (!quota.resetAt || !Number.isFinite(Date.parse(quota.resetAt)) || Date.parse(quota.resetAt) > Date.now());
const emit = (obj, code = 0) => { process.stdout.write(`${JSON.stringify(obj)}\n`); process.exitCode = code; };

function resetAtOf(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const time = Date.parse(value);
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (!Number.isFinite(time) || calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return null;
  return new Date(time).toISOString();
}

function begin(o) {
  const session = ident(o.session, 'session');
  const id = ident(o.id, 'id');
  const provider = label(o.provider, 'provider');
  const model = label(o.model, 'model');
  const ctx = context(session);
  const paths = parsePaths(o.paths);
  const handoff = o.handoff ? readHandoff(o.handoff) : null;
  withLock(ctx.dir, `task-${id}`, () => {
    const file = receiptFile(ctx, id);
    const prior = readJson(file);
    if (prior) {
      if (prior.provider !== provider || prior.model !== model) fail(`Task ${id} already begun with ${prior.provider}/${prior.model}`);
      if (!same(prior.root, ctx.root) || prior.paths.map((p) => p.path).join('\n') !== paths.join('\n')
        || (prior.handoff?.path ?? null) !== (handoff?.path ?? null)) fail(`Task ${id} already begun with a different context`);
      return emit({ ok: true, status: prior.status, id, reused: true, provider, model, branch: prior.branch, head: prior.head, receipt: file });
    }
    const quota = readJson(quotaFile(ctx, provider, model));
    if (quotaActive(quota)) return emit({ ok: false, status: 'unavailable', reason: 'quota', provider, model, since: quota.at, resetAt: quota.resetAt ?? null, taskId: quota.taskId }, 3);
    const receipt = {
      version: 1, session, id, provider, model, root: ctx.root, branch: ctx.branch, head: ctx.head, status: 'begun',
      begunAt: new Date().toISOString(), paths: paths.map((p) => ({ path: p, before: hashOwned(ctx.root, p) })),
      handoff: handoff && { path: handoff.path, before: handoff.sha256 },
    };
    atomicWrite(file, `${JSON.stringify(receipt, null, 2)}\n`, true);
    return emit({ ok: true, status: 'begun', id, reused: false, provider, model, branch: ctx.branch, head: ctx.head, receipt: file });
  });
}

function readStdin() {
  const chunks = [];
  let size = 0;
  const buf = Buffer.alloc(65536);
  for (;;) {
    let n;
    try { n = fs.readSync(0, buf, 0, buf.length, null); } catch (e) {
      if (e.code === 'EOF') break;
      if (e.code === 'EAGAIN') { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); continue; }
      throw e;
    }
    if (!n) break;
    size += n;
    if (size > MAX_INPUT) fail('Result JSON exceeds 1 MiB; refusing to load it');
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.includes(0)) fail('Result is binary; expected JSON text');
  return bytes.toString('utf8');
}
// Trace artifacts never carry base64 blobs or very long strings.
function sanitize(value, depth = 0) {
  if (typeof value === 'string') return value.length > 2000 || /^[A-Za-z0-9+/=\s]{256,}$/.test(value) ? `[omitted ${value.length} chars]` : value;
  if (depth > 8 || value === null || typeof value !== 'object') return depth > 8 ? '[omitted depth]' : value;
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => sanitize(v, depth + 1));
  return Object.fromEntries(Object.entries(value).slice(0, 100).map(([k, v]) => [k, sanitize(v, depth + 1)]));
}
// T3 reports options as [{id, value}]; a flat object is accepted too. Result is a small flat map, null when empty.
function normalizeOptions(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object') fail('options must be an array or object');
  let entries;
  if (Array.isArray(value)) {
    if (value.length > 20 || value.some((o) => !o || typeof o !== 'object' || typeof o.id !== 'string' || !o.id || o.id.length > 64)) fail('options entries must be {id, value}');
    entries = value.map((o) => [o.id, o.value]);
  } else entries = Object.entries(value);
  if (entries.some(([, v]) => !['string', 'number', 'boolean'].includes(typeof v))) fail('option values must be string, number or boolean');
  const flat = Object.fromEntries(entries);
  if (JSON.stringify(flat).length > 1024) fail('options too large');
  return entries.length ? flat : null;
}

function record(o) {
  const session = ident(o.session, 'session');
  const id = ident(o.id, 'id');
  const ctx = context(session);
  let payload;
  try { payload = JSON.parse(readStdin()); } catch (e) { if (e instanceof Fail) throw e; fail('stdin is not valid JSON'); }
  if (payload && typeof payload === 'object' && payload.structuredContent && typeof payload.structuredContent === 'object') payload = payload.structuredContent;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('Result must be a JSON object');
  const status = typeof payload.status === 'string' ? payload.status.toLowerCase() : '';
  if (![...OPEN, ...DONE].includes(status)) fail(`Unrecognized task status: ${String(payload.status).slice(0, 40)}`);
  const rawTaskId = payload.taskId ?? payload.task_id;
  const taskId = rawTaskId === undefined || rawTaskId === null ? null : taskIdOf(rawTaskId);
  if (OPEN.includes(status) && !taskId) fail('queued/running results must carry a taskId');
  const options = normalizeOptions(payload.options ?? payload.modelOptions);
  const failure = payload.failure && typeof payload.failure === 'object' ? payload.failure : {};
  const textFields = [...['summary', 'result', 'error', 'message', 'failureReason'].map((k) => payload[k]), failure.message].filter((v) => typeof v === 'string');
  const resetAt = resetAtOf(o['reset-at'] ?? failure.resetAt ?? payload.resetAt);
  const summary = (textFields[0] ?? '').slice(0, MAX_SUMMARY);
  const scan = textFields.map((t) => t.slice(0, MAX_SCAN)).join('\n').toLowerCase().replaceAll('’', "'");

  withLock(ctx.dir, `task-${id}`, () => {
    const file = receiptFile(ctx, id);
    const r = readJson(file);
    if (!r) fail(`No begun task ${id} for this session in this worktree`);
    if (!same(r.root, ctx.root)) fail('Task belongs to a different worktree');
    for (const [flag, field] of [['provider', 'provider'], ['model', 'model']]) {
      for (const given of [o[flag], payload[field], field === 'provider' ? payload.providerInstanceId : undefined]) {
        if (given !== undefined && given !== r[field]) fail(`${field} mismatch: task begun with ${r[field]}`);
      }
    }
    if (r.taskId && taskId && r.taskId !== taskId) fail(`taskId mismatch: task has ${r.taskId}`);
    if (o.handoff) {
      const h = readHandoff(o.handoff);
      if (r.handoff && r.handoff.path !== h.path) fail('--handoff differs from the one already bound to this task');
      r.handoff ??= { path: h.path, before: null };
    }
    if (DONE.includes(r.status)) {
      if (r.status !== status || r.taskId !== (taskId ?? r.taskId)) fail(`Task ${id} already terminal (${r.status})`);
      // A repeat of the terminal record may still bind or refresh the child's handoff once it exists.
      if (o.handoff) {
        r.handoff.after = handoffHash(r.handoff.path);
        r.handoff.changed = r.handoff.before !== null && r.handoff.before !== r.handoff.after;
        atomicWrite(file, `${JSON.stringify(r, null, 2)}
`);
      }
      return emit(summaryOf(r, true));
    }
    if (o.trace) {
      if (!path.isAbsolute(o.trace)) fail('--trace must be an absolute path');
      try { atomicWrite(o.trace, `${JSON.stringify(sanitize(payload), null, 2).slice(0, MAX_INPUT)}\n`, true); } catch (e) {
        if (e.code === 'EEXIST') fail('--trace destination already exists');
        throw e;
      }
    }
    const changed = r.paths.map((p) => ({ path: p.path, before: p.before, after: hashOwned(ctx.root, p.path) })).filter((p) => p.before !== p.after);
    const quota = status === 'failed' && (failure.class === 'usage_limit' ? 'usage_limit' : QUOTA_PHRASES.find((p) => scan.includes(p)));
    Object.assign(r, {
      status, taskId: taskId ?? r.taskId ?? null, options: options ?? r.options ?? null, summary, changed,
      branchAfter: ctx.branch, headAfter: ctx.head, recordedAt: new Date().toISOString(),
    });
    if (r.handoff) {
      r.handoff.after = handoffHash(r.handoff.path);
      r.handoff.changed = r.handoff.before !== null && r.handoff.before !== r.handoff.after;
    }
    if (quota) {
      withLock(ctx.dir, `quota-${quotaKey(r.provider, r.model)}`, () => {
        const previous = readJson(quotaFile(ctx, r.provider, r.model));
        let blockedUntil = resetAt;
        // A late task result cannot shorten another task's active quota block.
        if (quotaActive(previous)) {
          const previousReset = resetAtOf(previous.resetAt);
          blockedUntil = previousReset && resetAt ? new Date(Math.max(Date.parse(previousReset), Date.parse(resetAt))).toISOString() : null;
        }
        atomicWrite(quotaFile(ctx, r.provider, r.model), `${JSON.stringify({ provider: r.provider, model: r.model, taskId: r.taskId, id, phrase: quota, at: r.recordedAt, resetAt: blockedUntil })}\n`);
      });
    }
    atomicWrite(file, `${JSON.stringify(r, null, 2)}\n`);
    emit(summaryOf(r, false, Boolean(quota)));
  });
}
function summaryOf(r, reused, quota = false) {
  return {
    ok: true, id: r.id, status: r.status, taskId: r.taskId, provider: r.provider, model: r.model, options: r.options,
    changed: (r.changed ?? []).slice(0, 50).map((c) => c.path), changedCount: (r.changed ?? []).length,
    handoff: r.handoff && { path: r.handoff.path, changed: r.handoff.changed ?? false }, quotaUnavailable: quota, reused,
    summary: r.summary,
  };
}

function show(o) {
  const session = ident(o.session, 'session');
  const ctx = context(session);
  if (o.id) {
    const r = readJson(receiptFile(ctx, ident(o.id, 'id')));
    return r ? emit(r) : fail('No such task', 1);
  }
  const list = (sub) => (fs.existsSync(path.join(ctx.dir, sub)) ? fs.readdirSync(path.join(ctx.dir, sub)).filter((f) => f.endsWith('.json')).sort() : []);
  emit({
    ok: true,
    tasks: list('tasks').slice(0, 50).map((f) => readJson(path.join(ctx.dir, 'tasks', f))).map((r) => ({ id: r.id, status: r.status, provider: r.provider, model: r.model, taskId: r.taskId ?? null })),
    unavailable: list('quota').map((f) => readJson(path.join(ctx.dir, 'quota', f))).filter(quotaActive).map((q) => ({ provider: q.provider, model: q.model, since: q.at, resetAt: q.resetAt ?? null })),
  });
}

try {
  const o = parseArgs(process.argv.slice(2));
  ({ begin, record, show })[o.command](o);
} catch (e) {
  if (!(e instanceof Fail)) throw e;
  process.stderr.write(`${JSON.stringify({ ok: false, error: e.message })}\n`);
  process.exitCode = e.code;
}
