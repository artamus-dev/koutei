#!/usr/bin/env node
// Persist the first stage choice in the ticket's existing event log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { PATHS, STAGE_LABELS } from '../../../dashboard/fold.js';

let lock;
try {
  const [ticket, type, ...args] = process.argv.slice(2);
  if (!ticket || !PATHS[type]) throw new Error('Usage: stages.mjs <ticket> <feature|bug|spike|investigate> [--all | --skip stage ...]');
  const options = ['review', 'evidence', 'ask', 'merge', 'staging'].filter(s => PATHS[type].includes(s));
  const file = path.join(process.env.KOUTEI_HOME || path.join(os.homedir(), '.koutei'), 'events', ticket.replace(/[^A-Za-z0-9._-]/g, '_') + '.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { fs.mkdirSync(file + '.stages-lock'); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Stage choices are busy: retry after the other run finishes. If no stages.mjs process is running, remove ${file}.stages-lock and retry.`);
    throw error;
  }
  lock = file + '.stages-lock';
  const read = () => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse) : [];
  let events = read();
  let choice = events.find(e => e.ticket === ticket && e.data?.stageChoices)?.data.stageChoices;
  const emit = (stage, status, detail, ...extra) => {
    const bash = process.env.E2E_BASH || (process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash');
    const script = fileURLToPath(new URL('./event.sh', import.meta.url)).replace(/\\/g, '/');
    const result = spawnSync(bash, [script, ticket, stage, status, detail, ...extra], { encoding: 'utf8' });
    if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr);
    events = read();
    const saved = events.filter(e => e.ticket === ticket && e.stage === stage).at(-1);
    if (saved?.status !== status || saved.detail !== detail) throw new Error(`Could not persist ${stage} event`);
  };
  if (!choice && args.length) {
    if (!(args[0] === '--all' && args.length === 1) && !(args[0] === '--skip' && args.length > 1 && args.slice(1).every(s => options.includes(s)))) {
      throw new Error(`Choose --all or --skip followed by applicable stages: ${options.join(', ')}`);
    }
    const skipped = args[0] === '--all' ? [] : args.slice(1);
    if (skipped.includes('merge')) skipped.push('staging');
    choice = { type, skipped: options.filter(s => skipped.includes(s)) };
    emit('classify', 'ok', 'Stage choices saved', `type=${type}`, `data=${JSON.stringify({ stageChoices: choice })}`);
  }
  if (choice) {
    if (choice.type !== type || !Array.isArray(choice.skipped) || choice.skipped.some(s => !options.includes(s))) throw new Error('Saved stage choices do not match the classified work type');
    for (const stage of choice.skipped) {
      const detail = stage === 'staging' && choice.skipped.includes('merge') ? 'User skipped staging because the user skipped merge' : `User skipped ${STAGE_LABELS[stage]}`;
      const latest = events.filter(e => e.ticket === ticket && e.stage === stage).at(-1);
      if (latest?.status !== 'skip' || latest.detail !== detail) {
        emit(stage, 'skip', detail);
      }
    }
  }
  console.log(JSON.stringify({ selected: !!choice, type, options: options.map(stage => ({ stage, label: STAGE_LABELS[stage] })), skipped: choice?.skipped ?? [], run: PATHS[type].filter(s => !choice?.skipped.includes(s)) }));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (lock) fs.rmdirSync(lock);
}
