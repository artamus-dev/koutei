#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = {
  'agent-task.mjs': 'scripts/agent-task.mjs',
  'agent-task.md': 'docs/agent-task.md',
  'review-status.mjs': 'skills/ticket/scripts/review-status.mjs',
  'review-status.md': 'docs/review-status.md',
  'process.mjs': 'skills/ticket/scripts/process.mjs',
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function installAgentTools(directory = path.join(os.homedir(), '.agents', 'tools')) {
  const dir = path.resolve(directory);
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.lstatSync(dir).isDirectory() || fs.lstatSync(dir).isSymbolicLink()) throw new Error('Agent tools directory must be an ordinary directory');
  const manifest = path.join(dir, 'koutei-agent-tools.json');
  const prior = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')) : { files: [] };
  const entries = Object.entries(FILES).map(([name, source]) => {
    const bytes = fs.readFileSync(path.join(ROOT, source));
    const target = path.join(dir, name);
    let stat;
    try { stat = fs.lstatSync(target); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (stat) {
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Unsafe install target: ${target}`);
      const current = hash(fs.readFileSync(target));
      if (current !== hash(bytes) && !prior.files.some(file => file.name === name && file.sha256 === current)) throw new Error(`Preserving an existing or edited tool: ${target}`);
    }
    return { name, source, bytes, target, sha256: hash(bytes) };
  });
  const write = (target, bytes) => {
    const temp = `${target}.${randomUUID()}.tmp`;
    fs.writeFileSync(temp, bytes, { flag: 'wx' });
    fs.renameSync(temp, target);
  };
  for (const entry of entries) write(entry.target, entry.bytes);
  const result = { version: 1, sourceRoot: ROOT, installedAt: new Date().toISOString(), files: entries.map(({ name, source, sha256 }) => ({ name, source, sha256 })) };
  write(manifest, JSON.stringify(result, null, 2) + '\n');
  for (const entry of entries) if (hash(fs.readFileSync(entry.target)) !== entry.sha256) throw new Error(`Install verification failed: ${entry.name}`);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== '--dir' || !args[1])) throw new Error('Usage: install-agent-tools.mjs [--dir DIRECTORY]');
    console.log(JSON.stringify(installAgentTools(args[1])));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
