import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { installAgentTools } from '../scripts/install-agent-tools.mjs';

test('agent tool install verifies copies and preserves other tools and local edits', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koutei-tools-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'agent-session.mjs'), 'existing session tool');
  const first = installAgentTools(dir);
  assert.equal(first.files.length, 5);
  for (const file of first.files) assert.equal(createHash('sha256').update(fs.readFileSync(path.join(dir, file.name))).digest('hex'), file.sha256);
  assert.equal(fs.readFileSync(path.join(dir, 'agent-session.mjs'), 'utf8'), 'existing session tool');
  assert.doesNotThrow(() => installAgentTools(dir));
  fs.appendFileSync(path.join(dir, 'agent-task.mjs'), '\n// local edit');
  assert.throws(() => installAgentTools(dir), /Preserving an existing or edited tool/);
  assert.match(fs.readFileSync(path.join(dir, 'agent-task.mjs'), 'utf8'), /local edit/);
});

test('agent tool install rejects dangling and live symlink targets', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koutei-tools-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const link = path.join(dir, 'agent-task.mjs');
  try { fs.symlinkSync(path.join(dir, 'missing-target'), link); } catch (error) { return t.skip(`symlinks unsupported: ${error.code}`); }
  assert.throws(() => installAgentTools(dir), /Unsafe install target/);
  assert.equal(fs.existsSync(path.join(dir, 'missing-target')), false);
  assert.equal(fs.existsSync(path.join(dir, 'koutei-agent-tools.json')), false);
});
