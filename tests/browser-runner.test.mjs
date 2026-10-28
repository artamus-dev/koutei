import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runSuite } from "../scripts/test-browser.mjs";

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
