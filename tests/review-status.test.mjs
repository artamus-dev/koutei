import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reviewStatus } from '../skills/ticket/scripts/review-status.mjs';

function fixture(t, review, { auth = true, authExit = 0, help = '--agent --deep', stored = 'stored finding\n' } = {}) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'koutei-review-status-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const calls = [];
  const run = async (_command, args, options) => {
    calls.push(args);
    if (args[0] === 'auth') { options.onStdout(Buffer.from(JSON.stringify({ authenticated: auth }))); return { status: authExit }; }
    if (args[1] === '--help') { options.onStdout(Buffer.from(help)); return { status: 0 }; }
    if (args[1] === 'findings') { options.onStdout(Buffer.from(stored)); return { status: 0 }; }
    return review(options);
  };
  return { out, calls, options: { out, base: 'main', deep: true, includeUntracked: true, command: ['fake-coderabbit'], run }, saved: () => JSON.parse(fs.readFileSync(path.join(out, 'coderabbit-status.json'), 'utf8')), findings: () => fs.readFileSync(path.join(out, 'coderabbit-findings.jsonl'), 'utf8') };
}
const emit = (options, event) => options.onStdout(Buffer.from(JSON.stringify(event) + '\n'));

test('successful deep review records an explicit completion and preserves Unicode findings', async t => {
  const finding = { type: 'finding', path: 'café.js', severity: 'major', message: 'Fix it' };
  const ctx = fixture(t, async options => {
    const line = Buffer.from(JSON.stringify(finding) + '\n');
    const split = line.indexOf(Buffer.from('é')) + 1;
    options.onStdout(line.subarray(0, split));
    options.onStdout(line.subarray(split));
    options.onStdout(Buffer.from('{ "type": "complete", "outcome": "completed" }\n'));
    return { status: 0 };
  });
  const status = await reviewStatus(ctx.options);
  assert.equal(status.complete, true);
  assert.equal(status.authentication, 'authenticated');
  assert.equal(status.transport, 'completed');
  assert.equal(status.finalFindings, 1);
  assert.deepEqual(JSON.parse(ctx.findings()), finding);
  assert.deepEqual(ctx.saved(), status);
  assert(ctx.calls.at(-1).includes('--deep'));
  assert(ctx.calls.at(-1).includes('--include-untracked'));
});

test('WebSocket failure retains provisional events without claiming a completed review', async t => {
  const ctx = fixture(t, async options => {
    emit(options, { type: 'finding', message: 'provisional' });
    options.onStderr(Buffer.from('Connection failed: WebSocket closed (TRPCWebSocketClosedError)'));
    return { status: 1 };
  });
  fs.writeFileSync(path.join(ctx.out, 'coderabbit-findings.jsonl'), 'stale');
  const status = await reviewStatus(ctx.options);
  assert.equal(status.authentication, 'authenticated');
  assert.equal(status.transport, 'failed');
  assert.equal(status.complete, false);
  assert.equal(status.provisionalFindings, 1);
  assert.equal(status.finalFindings, null);
  assert.equal(ctx.findings(), '');
  assert.match(fs.readFileSync(path.join(ctx.out, 'coderabbit-findings.provisional.jsonl'), 'utf8'), /provisional/);
  assert.match(ctx.saved().error, /TRPCWebSocketClosedError/);
});

test('zero exit without completion is incomplete even with zero findings', async t => {
  const ctx = fixture(t, async () => ({ status: 0 }));
  const status = await reviewStatus(ctx.options);
  assert.equal(status.complete, false);
  assert.equal(status.finalFindings, null);
  assert.match(status.error, /without a successful completion/);
});

test('failed completion and oversized machine events fail closed', async t => {
  for (const oversized of [false, true]) {
    const ctx = fixture(t, async options => {
      if (oversized) options.onStdout(Buffer.alloc(1024 * 1024 + 1, 120));
      options.onStdout(Buffer.from('\n'));
      emit(options, { type: 'complete', outcome: oversized ? 'completed' : 'failed' });
      return { status: 0 };
    });
    assert.equal((await reviewStatus(ctx.options)).complete, false);
    assert.equal(ctx.findings(), '');
  }
});

test('authentication and capability failures do not start a review', async t => {
  for (const setup of [{ auth: false }, { help: '--agent' }]) {
    const ctx = fixture(t, async () => { throw Error('review must not run'); }, setup);
    const status = await reviewStatus(ctx.options);
    assert.equal(status.complete, false);
    assert.equal(status.transport, 'not-tested');
    assert(!ctx.calls.some(args => args.includes('--base')));
  }
});

test('a failed preflight in a reused directory clears the previous run evidence but keeps unrelated files', async t => {
  const ctx = fixture(t, async options => {
    emit(options, { type: 'finding', path: 'old.js', message: 'old' });
    emit(options, { type: 'complete', outcome: 'completed' });
    return { status: 0 };
  });
  assert.equal((await reviewStatus(ctx.options)).complete, true);
  fs.writeFileSync(path.join(ctx.out, 'ocr.json'), 'keep');
  const failing = fixture(t, async () => { throw Error('review must not run'); }, { auth: false });
  const status = await reviewStatus({ ...failing.options, out: ctx.out });
  assert.equal(status.complete, false);
  assert.equal(status.finalFindings, null);
  assert.equal(ctx.saved().complete, false);
  assert.equal(ctx.findings(), '');
  for (const name of ['coderabbit.jsonl', 'coderabbit.err', 'coderabbit-findings.provisional.jsonl']) assert.equal(fs.existsSync(path.join(ctx.out, name)), false);
  assert.equal(fs.readFileSync(path.join(ctx.out, 'ocr.json'), 'utf8'), 'keep');
});

test('diagnostics distinguish authentication from untested transport', async t => {
  const ctx = fixture(t, async () => { throw Error('review must not run'); });
  const status = await reviewStatus({ ...ctx.options, diagnose: true });
  assert.equal(status.phase, 'ready');
  assert.equal(status.authentication, 'authenticated');
  assert.equal(status.transport, 'not-tested');
  assert.equal(status.complete, false);
});

test('cached findings are recovered only after successful review completion', async t => {
  const ctx = fixture(t, async options => {
    emit(options, { type: 'message', text: 'No fresh detailed file review' });
    emit(options, { type: 'complete', outcome: 'completed' });
    return { status: 0 };
  });
  const status = await reviewStatus(ctx.options);
  assert.equal(status.complete, true);
  assert.equal(status.reusedStoredFindings, true);
  assert.equal(status.finalFindings, null);
  assert.equal(ctx.findings(), 'stored finding\n');
});

test('a process deadline saves durable incomplete status and partial findings', async t => {
  const ctx = fixture(t, async options => {
    emit(options, { type: 'finding', message: 'partial' });
    throw Object.assign(new Error('review timed out'), { code: 'ETIMEDOUT' });
  });
  const status = await reviewStatus(ctx.options);
  assert.equal(status.complete, false);
  assert.equal(status.provisionalFindings, 1);
  assert.match(ctx.saved().error, /timed out/);
  assert.equal(ctx.findings(), '');
});
