import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fold, PATHS } from '../dashboard/fold.js';

test('stage choices survive resume and keep user skips visible', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-choice-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cli = (...args) => {
    const result = spawnSync(process.execPath, ['skills/ticket/scripts/stages.mjs', 'KO-10', 'feature', ...args], {
      encoding: 'utf8', env: { ...process.env, KOUTEI_HOME: home, JIRA_PROVIDER: 'mock' },
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  assert.equal(cli().selected, false);
  assert.deepEqual(cli('--skip', 'review', 'merge').skipped, ['review', 'merge', 'staging']);
  assert.deepEqual(cli('--all').skipped, ['review', 'merge', 'staging'], 'resume keeps first choice');
  const events = fs.readFileSync(path.join(home, 'events/KO-10.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const ticket = fold(events)[0];
  for (const stage of ['review', 'merge', 'staging']) {
    assert.equal(ticket.stages[stage].status, 'skip');
    assert.match(ticket.stages[stage].detail, /user skipped/i);
  }
  assert.equal(events.filter(e => e.data?.stageChoices).length, 1);
  fs.appendFileSync(path.join(home, 'events/KO-10.jsonl'), JSON.stringify({ ts: new Date().toISOString(), ticket: 'KO-10', stage: 'merge', status: 'needs', detail: 'Ready to merge' }) + '\n');
  cli();
  const restored = fs.readFileSync(path.join(home, 'events/KO-10.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(fold(restored)[0].stages.merge.status, 'skip', 'readiness events cannot erase the user skip');
  const count = restored.length;
  cli();
  assert.equal(fs.readFileSync(path.join(home, 'events/KO-10.jsonl'), 'utf8').trim().split('\n').length, count, 'resume is idempotent');
});

test('concurrent choices cannot save conflicting skips', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-choice-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, KOUTEI_HOME: home, JIRA_PROVIDER: 'mock' };
  const choose = (stage) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['skills/ticket/scripts/stages.mjs', 'RACE', 'feature', '--skip', stage], { env });
    child.on('error', reject);
    child.on('exit', code => resolve(code));
  });
  const results = await Promise.all([choose('review'), choose('evidence')]);
  assert.ok(results.includes(0));
  const events = fs.readFileSync(path.join(home, 'events/RACE.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const choices = events.filter(e => e.data?.stageChoices);
  assert.equal(choices.length, 1);
  assert.deepEqual(events.filter(e => e.status === 'skip').map(e => e.stage), choices[0].data.stageChoices.skipped);
});

test('only applicable stages are offered and all stages preserves each work type path', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-choice-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const expected = {
    feature: ['review', 'evidence', 'ask', 'merge', 'staging'],
    bug: ['review', 'evidence', 'ask', 'merge', 'staging'],
    spike: ['ask'],
    investigate: [],
  };
  for (const [type, options] of Object.entries(expected)) {
    const result = spawnSync(process.execPath, ['skills/ticket/scripts/stages.mjs', type, type, '--all'], {
      encoding: 'utf8', env: { ...process.env, KOUTEI_HOME: home, JIRA_PROVIDER: 'mock' },
    });
    assert.equal(result.status, 0, result.stderr);
    const plan = JSON.parse(result.stdout);
    assert.deepEqual(plan.options.map(o => o.stage), options);
    assert.deepEqual(plan.skipped, []);
    assert.equal(plan.selected, true);
    assert.deepEqual(plan.run, PATHS[type]);
  }
  const invalid = spawnSync(process.execPath, ['skills/ticket/scripts/stages.mjs', 'invalid', 'spike', '--skip', 'merge'], {
    encoding: 'utf8', env: { ...process.env, KOUTEI_HOME: home },
  });
  assert.equal(invalid.status, 1);
  assert.equal(fs.existsSync(path.join(home, 'events/invalid.jsonl')), false);
});
