#!/usr/bin/env node
// Syntax-checks every tracked or unignored script (node --check for JS, bash -n for shell),
// then runs ESLint's no-undef and no-useless-escape on the JS that parses.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const configFile = fileURLToPath(new URL('../eslint.config.mjs', import.meta.url));
const git = (...args) => execFileSync('git', [...args, '--', '*.js', '*.mjs', '*.sh'], { encoding: 'utf8', maxBuffer: 64 << 20 })
  .split('\0')
  .filter(Boolean);

// Tracked files deleted from the worktree still appear in --cached; skip them.
const files = [...new Set([...git('ls-files', '-z', '--cached', '--others', '--exclude-standard')])]
  .filter((file) => fs.existsSync(file) && fs.statSync(file).isFile());

const failures = new Map();
const fail = (file, text) => failures.set(file, (failures.get(file) ?? '') + text);

const jsFiles = [];
for (const file of files) {
  const isShell = file.endsWith('.sh');
  const [cmd, args] = isShell ? ['bash', ['-n', '--', file]] : [process.execPath, ['--check', '--', file]];
  const result = spawnSync(cmd, args, { encoding: 'utf8' });
  if (result.status !== 0) fail(file, `${result.stderr || result.error}\n`);
  else if (!isShell) jsFiles.push(file);
}

// Explicit config: fixture repos and other cwds never pick up their own ESLint config.
const eslint = new ESLint({ overrideConfigFile: configFile, cwd: process.cwd() });
for (const file of jsFiles) {
  const filePath = path.resolve(file);
  const source = fs.readFileSync(file, 'utf8');
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(source)) {
    fail(file, 'Unescaped control byte in JavaScript source; use an explicit escape\n');
    continue;
  }
  const [result] = await eslint.lintText(source, { filePath });
  for (const m of result.messages) {
    fail(file, `${m.line}:${m.column} ${m.severity === 2 ? 'error' : 'warning'} ${m.message} ${m.ruleId ?? ''}\n`);
  }
}

for (const [file, text] of failures) process.stderr.write(`${file}\n${text}`);
console.log(`lint: ${files.length - failures.size}/${files.length} files ok`);
process.exit(failures.size ? 1 : 0);
