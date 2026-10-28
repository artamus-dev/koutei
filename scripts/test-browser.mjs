#!/usr/bin/env node
// Dashboard browser tests against a throwaway demo server, driven by the repo-pinned Playwright.
// Usage: node scripts/test-browser.mjs [archive|delivery|features|notifications|ui ...]
// Exits non-zero when Playwright or Chromium is missing or any scenario throws.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromiumUnavailable } from './playwright.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dashboard', 'server.mjs');
const TESTS = path.join(ROOT, 'tests');

// Scenario files are `async page => {...}` expressions; each group gets its own server and browser context.
export const GROUPS = {
  archive: ['dashboard-archive.browser.js'],
  delivery: ['dashboard-delivery.browser.js'],
  features: ['dashboard-features.browser.js'],
  notifications: ['dashboard-notifications.browser.js'],
  ui: ['sidebar.browser.js', 'session-ui.js'],
};

export async function loadScenario(file, dir = TESTS) {
  const source = `export default (${fs.readFileSync(path.join(dir, file), 'utf8')}\n)`;
  const { default: run } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  if (typeof run !== 'function') throw new Error(`${file} is not an async page function`);
  return run;
}

export function startServer(home) {
  const proc = spawn(process.execPath, [SERVER, '--demo', '--port', '0'], {
    env: { ...process.env, KOUTEI_HOME: home, KOUTEI_NO_BROWSER: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stderr.on('data', (d) => (log += d));
  const stop = async () => {
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    const exited = new Promise((resolve) => proc.once('exit', resolve));
    proc.kill();
    const killer = setTimeout(() => proc.kill('SIGKILL'), 3000);
    await exited;
    clearTimeout(killer);
  };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => stop().then(() => reject(new Error(`dashboard did not start:\n${log}`))), 10000);
    proc.stdout.on('data', (d) => {
      log += d;
      const m = /http:\/\/[^\s)]+/.exec(log);
      if (m) { clearTimeout(timer); resolve({ url: m[0], stop }); }
    });
    proc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`dashboard exited ${code}:\n${log}`)); });
    proc.once('error', (error) => { clearTimeout(timer); reject(error); });
  });
}

async function runGroup(browser, name, files, { start = startServer, load = loadScenario, home }) {
  const server = await start(home);
  let context;
  try {
    context = await browser.newContext();
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    await page.goto(server.url);
    await page.locator('#rail button[data-ticket]').first().waitFor({ timeout: 10000 });
    for (const file of files) {
      const scenario = await load(file);
      const result = await scenario(page);
      if (consoleErrors.length) throw new Error(`console errors after ${file}:\n${consoleErrors.join('\n')}`);
      console.log(`ok ${name}/${file}: ${result}`);
    }
  } finally {
    await context?.close().catch(() => {});
    await server.stop();
  }
}

// Throws on the first failure after cleaning up. Returns the number of groups run.
export async function runSuite({ chromium, names = Object.keys(GROUPS), start, load } = {}) {
  const unknown = names.filter((n) => !GROUPS[n]);
  if (unknown.length) throw new Error(`unknown browser group: ${unknown.join(', ')} (known: ${Object.keys(GROUPS).join(', ')})`);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'koutei-browser-'));
  const cwd = process.cwd();
  process.chdir(home); // scenarios write screenshots to relative paths
  let browser;
  try {
    try {
      browser = await chromium.launch({ headless: true });
    } catch (error) {
      throw new Error(`cannot launch Chromium: ${error.message}\nrun \`npm run playwright -- install chromium\``);
    }
    for (const name of names) await runGroup(browser, name, GROUPS[name], { start, load, home });
    return names.length;
  } finally {
    await browser?.close().catch(() => {});
    process.chdir(cwd);
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function main() {
  const missing = await chromiumUnavailable();
  if (missing) throw new Error(missing);
  const { chromium } = await import('playwright');
  const names = process.argv.slice(2);
  const count = await runSuite({ chromium, names: names.length ? names : undefined });
  console.log(`browser tests passed: ${count} group(s)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
