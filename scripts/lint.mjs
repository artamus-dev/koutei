#!/usr/bin/env node
// Syntax-checks every tracked script: node --check for JS, bash -n for shell.
import { execFileSync, spawnSync } from 'node:child_process';

const files = execFileSync('git', ['ls-files', '-z', '--', '*.js', '*.mjs', '*.sh'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

let failed = 0;
for (const file of files) {
  const [cmd, args] = file.endsWith('.sh') ? ['bash', ['-n', '--', file]] : [process.execPath, ['--check', '--', file]];
  const result = spawnSync(cmd, args, { encoding: 'utf8' });
  if (result.status !== 0) {
    failed++;
    process.stderr.write(`${file}\n${result.stderr || result.error}\n`);
  }
}

console.log(`lint: ${files.length - failed}/${files.length} files ok`);
process.exit(failed ? 1 : 0);
