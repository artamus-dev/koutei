import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runSuite, startServer } from "../scripts/test-browser.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LAUNCHER = path.join(ROOT, "scripts", "playwright.mjs");
const RUNNER = path.join(ROOT, "scripts", "test-browser.mjs");

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-runner-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const launcher = (cli, ...args) =>
  spawnSync(process.execPath, [LAUNCHER, ...args], { encoding: "utf8", env: { ...process.env, KOUTEI_PLAYWRIGHT_CLI: cli } });

test("launcher runs the CLI by absolute path and forwards args and exit code", (t) => {
  const cli = path.join(tmp(t), "cli.js");
  fs.writeFileSync(cli, "console.log('args:' + process.argv.slice(2).join(' ')); process.exit(Number(process.argv[2]));");
  const ok = launcher(cli, "0", "install");
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /args:0 install/);
  assert.equal(launcher(cli, "7").status, 7);
});

test("launcher fails when the CLI is missing", (t) => {
  const r = launcher(path.join(tmp(t), "missing.js"), "--version");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /npm ci/);
});

test("launcher resolves the pinned local CLI", () => {
  const r = spawnSync(process.execPath, [LAUNCHER, "--version"], { encoding: "utf8", env: { ...process.env, KOUTEI_PLAYWRIGHT_CLI: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Version \d+\.\d+\.\d+/);
});

// Fake browser stack: records cleanup and lets a scenario throw.
function fakes({ scenario, launchError, contextError } = {}) {
  const calls = [];
  const page = { on() {}, goto: async () => {}, locator: () => ({ first: () => ({ waitFor: async () => {} }) }) };
  const chromium = {
    launch: async () => {
      if (launchError) throw new Error(launchError);
      return { newContext: async () => { if (contextError) throw new Error(contextError); return { newPage: async () => page, close: async () => calls.push("context") }; }, close: async () => calls.push("browser") };
    },
  };
  return {
    calls,
    chromium,
    start: async () => ({ url: "http://127.0.0.1:1", stop: async () => calls.push("server") }),
    load: () => scenario ?? (async () => "PASS"),
  };
}

test("suite runs every group and cleans up", async () => {
  const f = fakes();
  assert.equal(await runSuite({ chromium: f.chromium, start: f.start, load: f.load, names: ["archive", "ui"] }), 2);
  assert.deepEqual(f.calls.filter((c) => c === "server"), ["server", "server"]);
  assert.equal(f.calls.at(-1), "browser");
});

test("suite fails and still stops the server and browser when a scenario throws", async () => {
  const f = fakes({ scenario: async () => { throw new Error("Mobile must not overflow"); } });
  await assert.rejects(runSuite({ chromium: f.chromium, start: f.start, load: f.load, names: ["features"] }), /Mobile must not overflow/);
  assert.deepEqual(f.calls, ["context", "server", "browser"]);
});

test("suite fails on a missing browser and on unknown groups", async () => {
  const f = fakes({ launchError: "Executable doesn't exist" });
  await assert.rejects(runSuite({ chromium: f.chromium, start: f.start, load: f.load, names: ["ui"] }), /cannot launch Chromium.*install chromium/s);
  await assert.rejects(runSuite({ chromium: f.chromium, names: ["nope"] }), /unknown browser group: nope/);
});

test("suite stops its server when creating the browser context fails", async () => {
  const f = fakes({ contextError: "context creation failed" });
  await assert.rejects(runSuite({ chromium: f.chromium, start: f.start, load: f.load, names: ["ui"] }), /context creation failed/);
  assert.deepEqual(f.calls, ["server", "browser"]);
});

test("runner exits non-zero for an unknown group", () => {
  const r = spawnSync(process.execPath, [RUNNER, "nope"], { encoding: "utf8" });
  assert.notEqual(r.status, 0);
});

test("server cleanup settles when the server already exited from a signal", async (t) => {
  const proc = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(), stderr: new EventEmitter(), exitCode: null, signalCode: null,
    kill: t.mock.fn(),
  });
  const original = childProcess.spawn;
  childProcess.spawn = () => proc;
  syncBuiltinESMExports();
  let timeout;
  try {
    const ready = startServer(tmp(t));
    proc.stdout.emit("data", "koutei dashboard: http://127.0.0.1:1234 (demo data)");
    const server = await ready;
    proc.signalCode = "SIGTERM";
    proc.emit("exit", null, "SIGTERM");
    await Promise.race([
      server.stop(),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("cleanup waited for a second exit")), 200); }),
    ]);
    assert.equal(proc.kill.mock.callCount(), 0);
  } finally {
    clearTimeout(timeout);
    proc.emit("exit", null, "SIGTERM");
    childProcess.spawn = original;
    syncBuiltinESMExports();
  }
});

test("npm test discovers only test modules, even without Chromium", (t) => {
  const dir = tmp(t);
  const preload = path.join(dir, "discovery.mjs");
  fs.writeFileSync(preload, 'if (process.argv[1]) { console.log("DISCOVERED " + process.argv[1]); process.exit(0); }');
  const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const args = scripts.test.match(/"[^"]*"|\S+/g).slice(1).map((arg) => arg.replace(/^"|"$/g, ""));
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(dir, "no-browsers") };
  delete env.NODE_TEST_CONTEXT;
  const discovery = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, ...args], {
    cwd: ROOT, encoding: "utf8", timeout: 15000, env,
  });
  assert.equal(discovery.status, 0, discovery.stdout + discovery.stderr);
  const found = [...discovery.stdout.matchAll(/DISCOVERED (.+)/g)].map((m) => path.relative(ROOT, m[1].trim()).replaceAll("\\", "/")).sort();
  const expected = fs.readdirSync(path.join(ROOT, "tests")).filter((name) => name.endsWith(".test.mjs")).map((name) => `tests/${name}`).sort();
  assert.deepEqual(found, expected);
  const browser = spawnSync(process.execPath, [RUNNER], {
    cwd: ROOT, encoding: "utf8", env,
  });
  assert.equal(browser.status, 1);
  assert.match(browser.stderr, /Chromium is not installed/);
});
