#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runGh } from './gh.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.KOUTEI_HOME || path.join(os.homedir(), '.koutei');
const dir = path.join(home, 'waiters');
const bash = process.env.KOUTEI_BASH || process.env.E2E_BASH || (process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash');
const keyFor = ticket => createHash('sha256').update(ticket).digest('hex');
const save = (file, job) => { fs.writeFileSync(`${file}.tmp`, JSON.stringify(job)); fs.renameSync(`${file}.tmp`, file); };

export function validateJob(job) {
  if (!job.ticket || !path.isAbsolute(job.cwd) || !['pr', 'staging'].includes(job.kind)) throw new Error('Invalid waiter job');
  if (job.kind === 'pr' ? !/^(?:[1-9]\d*|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*)$/.test(job.target) : !/^[a-f0-9]{40}$/i.test(job.target)) throw new Error('Invalid waiter target');
  if (!Array.isArray(job.flags) || job.flags.some(f => !['--merge', '--no-approval'].includes(f)) || (job.kind !== 'pr' && job.flags.length)) throw new Error('Invalid waiter flags');
  return job;
}

function launch(key) {
  const log = fs.openSync(path.join(dir, `${key}.log`), 'a');
  try {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'worker', key], { detached: true, stdio: ['ignore', log, log], windowsHide: true });
    child.on('error', error => console.error(`Could not start waiter: ${error.message}`));
    child.unref();
  } finally { fs.closeSync(log); }
}

async function worker(key) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid waiter key');
  const file = path.join(dir, `${key}.json`);
  const lock = `${file}.lock`;
  try { fs.mkdirSync(lock); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let pid;
    try { pid = Number(fs.readFileSync(path.join(lock, 'pid'), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (!Number.isInteger(pid) || pid <= 0) throw new Error('Invalid waiter lock; inspect the lock before recovery');
    try { process.kill(pid, 0); return; } catch (e) { if (e.code !== 'ESRCH') throw e; }
    fs.rmSync(lock, { recursive: true });
    return worker(key);
  }
  fs.writeFileSync(path.join(lock, 'pid'), String(process.pid));
  try {
    let job = validateJob(JSON.parse(fs.readFileSync(file, 'utf8')));
    Object.assign(process.env, job.env || {});
    if (job.state !== 'pending') return;
    while (job.state === 'pending') {
      let output = '';
      const code = await new Promise((resolve, reject) => {
        const child = spawn(bash, [path.join(here, `wait-${job.kind === 'pr' ? 'pr' : 'staging'}.sh`).replaceAll('\\', '/'), job.target, ...job.flags], { cwd: job.cwd, env: { ...process.env, TICKET: job.ticket, KOUTEI_NO_BROWSER: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        child.stdout.on('data', chunk => { process.stdout.write(chunk); output = (output + chunk).slice(-8192); });
        child.stderr.on('data', chunk => process.stderr.write(chunk));
        child.once('error', reject);
        child.once('exit', resolve);
      });
      if (code === 2) { await new Promise(resolve => setTimeout(resolve, 60000)); continue; }
      job.state = code === 0 ? 'complete' : 'needs';
      job.exitCode = code;
      job.result = output.trim().split(/\r?\n/).at(-1) || '';
      if (code === 0 && job.kind === 'pr' && job.flags.includes('--merge')) {
        const sha = runGh(['pr', 'view', job.target, '--json', 'mergeCommit', '--jq', '.mergeCommit.oid'], { cwd: job.cwd }).trim();
        const completion = spawnSync(bash, [path.join(here, 'completion.sh').replaceAll('\\', '/')], { cwd: job.cwd, encoding: 'utf8', windowsHide: true });
        if (completion.status !== 0) throw new Error('Could not resolve staging handoff');
        const eventFile = path.join(home, 'events', job.ticket.replace(/[^A-Za-z0-9._-]/g, '_') + '.jsonl');
        const events = fs.existsSync(eventFile) ? fs.readFileSync(eventFile, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse) : [];
        const choices = events.find(e => e.ticket === job.ticket && e.data?.stageChoices)?.data.stageChoices;
        if (choices?.skipped?.includes('staging')) {
          const type = events.find(e => e.ticket === job.ticket && e.type)?.type || 'feature';
          const restored = spawnSync(process.execPath, [path.join(here, 'stages.mjs'), job.ticket, type], { cwd: job.cwd, stdio: 'pipe', windowsHide: true });
          if (restored.status !== 0) throw new Error('Could not restore skipped staging checkpoint');
        }
        if (completion.stdout.trim() !== 'merge' && !choices?.skipped?.includes('staging')) {
          job = validateJob({ ...job, kind: 'staging', target: sha, flags: [], state: 'pending' });
          save(file, job);
          continue;
        }
      }
      save(file, job);
      const notification = spawnSync(process.execPath, [path.join(here, 'chat.mjs'), 'notify', `${job.ticket}: ${job.kind} ${job.state}. ${job.result || job.target}`], { cwd: job.cwd, stdio: 'inherit', windowsHide: true });
      if (notification.status !== 0) console.error('Notification pending: configure chat and notify manually.');
    }
  } finally { fs.rmSync(lock, { recursive: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [command, ticket, kind, target, ...flags] = process.argv.slice(2);
    fs.mkdirSync(dir, { recursive: true });
    if (command === 'worker') await worker(ticket);
    else if (command === 'start') {
      const env = Object.fromEntries(['COMPLETION', 'STAGING_CHECK'].filter(k => process.env[k] !== undefined).map(k => [k, process.env[k]]));
      const job = validateJob({ ticket, kind, target, flags, cwd: process.cwd(), env, state: 'pending' });
      const key = keyFor(ticket), file = path.join(dir, `${key}.json`);
      if (fs.existsSync(`${file}.lock`)) throw new Error('Waiter is active; inspect status before recovery');
      if (fs.existsSync(file)) {
        if (JSON.parse(fs.readFileSync(file, 'utf8')).state === 'pending') throw new Error('Ticket already has a pending waiter; use resume');
        save(file, job);
      } else fs.writeFileSync(file, JSON.stringify(job), { flag: 'wx' });
      launch(key); console.log(file);
    } else if (command === 'resume' || command === 'status') {
      for (const name of fs.readdirSync(dir).filter(n => /^[a-f0-9]{64}\.json$/.test(n))) {
        const job = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
        if (ticket && job.ticket !== ticket) continue;
        if (command === 'resume' && job.state === 'pending') launch(name.slice(0, -5));
        console.log(JSON.stringify(job));
      }
    } else throw new Error('Usage: waiters.mjs start <ticket> pr|staging <target> [--merge] [--no-approval] | resume [ticket] | status [ticket]');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
