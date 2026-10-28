#!/usr/bin/env node
// Canonical Playwright launcher: runs the repo-pinned CLI (node_modules/playwright) by absolute path.
// Never uses a global CLI or the network. Usage: node scripts/playwright.mjs <playwright args>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const INSTALL_HINT = 'run `npm ci`, then `npm run playwright -- install chromium` (add --with-deps on Linux CI)';

// KOUTEI_PLAYWRIGHT_CLI overrides the CLI path (tests only).
export function resolveCli() {
  if (process.env.KOUTEI_PLAYWRIGHT_CLI) return path.resolve(process.env.KOUTEI_PLAYWRIGHT_CLI);
  const require = createRequire(import.meta.url);
  try {
    return path.join(path.dirname(require.resolve('playwright/package.json')), 'cli.js');
  } catch {
    throw new Error(`local playwright package not installed: ${INSTALL_HINT}`);
  }
}

// Returns a reason string when the local Chromium cannot run, or false when it can.
export async function chromiumUnavailable() {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    return `local playwright package not installed: ${INSTALL_HINT}`;
  }
  const exe = chromium.executablePath();
  return exe && fs.existsSync(exe) ? false : `Chromium is not installed: ${INSTALL_HINT}`;
}

function main() {
  let cli;
  try {
    cli = resolveCli();
    if (!fs.statSync(cli).isFile()) throw new Error();
  } catch (error) {
    console.error(error.code === "ENOENT" || !error.message ? `playwright CLI not found at ${cli}: ${INSTALL_HINT}` : error.message);
    process.exit(1);
  }
  const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit' });
  if (result.error) {
    console.error(`playwright CLI failed to start: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
