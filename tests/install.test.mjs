import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fwd = (p) => p.replaceAll(path.sep, "/");
const LEGACY = ".ticket-to-" + "ship";
const bash = (process.platform === "win32" ? ["C:/Program Files/Git/bin/bash.exe", "bash"] : ["bash"]).find((b) => spawnSync(b, ["-c", "true"]).status === 0);

function run(t, { gitconfig = "" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-install-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const home = path.join(dir, "home");
  fs.mkdirSync(home);
  // Legacy installer tests stay offline; setup behavior has its own isolated suite.
  const claude = path.join(home, ".claude"), codex = path.join(home, ".codex");
  for (const agent of [claude, codex]) for (const skill of ["pr", "tdd", "playwright-cli", "impeccable"]) {
    fs.mkdirSync(path.join(agent, "skills", skill), { recursive: true });
    fs.writeFileSync(path.join(agent, "skills", skill, "SKILL.md"), "fixture");
  }
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "codex"), '#!/bin/sh\necho \'[{"name":"unrelated"}]\'\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "codex.cmd"), '@echo [{"name":"unrelated"}]\r\n');
  const cfg = path.join(dir, "gitconfig");
  fs.writeFileSync(cfg, gitconfig.replaceAll("$DIR", fwd(dir)));
  const env = { ...process.env, HOME: fwd(home), USERPROFILE: home, CLAUDE_CONFIG_DIR: fwd(claude), CODEX_HOME: fwd(codex), PATH: bin + path.delimiter + process.env.PATH, GIT_CONFIG_GLOBAL: fwd(cfg), GIT_CONFIG_NOSYSTEM: "1", XDG_CONFIG_HOME: fwd(path.join(home, ".config")) };
  delete env.KOUTEI_HOME;
  const install = () => spawnSync(bash, [fwd(path.join(ROOT, "install.sh"))], { env, encoding: "utf8" });
  return { dir, home, cfg, install };
}

test("install moves the legacy home to ~/.koutei when the latter is absent", { skip: !bash }, (t) => {
  const c = run(t);
  fs.mkdirSync(path.join(c.home, LEGACY, "events"), { recursive: true });
  fs.writeFileSync(path.join(c.home, LEGACY, "events", "KO-1.jsonl"), "{}\n");
  assert.equal(c.install().status, 0);
  assert.equal(fs.existsSync(path.join(c.home, LEGACY)), false);
  assert.equal(fs.readFileSync(path.join(c.home, ".koutei", "events", "KO-1.jsonl"), "utf8"), "{}\n");
});

test("install leaves an existing ~/.koutei alone", { skip: !bash }, (t) => {
  const c = run(t);
  fs.mkdirSync(path.join(c.home, ".koutei"));
  fs.mkdirSync(path.join(c.home, LEGACY));
  assert.equal(c.install().status, 0);
  assert.equal(fs.existsSync(path.join(c.home, LEGACY)), true);
});

test("install adds .koutei/ once to the default global ignore and keeps git config unchanged", { skip: !bash }, (t) => {
  const c = run(t);
  const before = fs.readFileSync(c.cfg, "utf8");
  c.install();
  c.install();
  const ignore = path.join(c.home, ".config", "git", "ignore");
  assert.deepEqual(fs.readFileSync(ignore, "utf8").split("\n").filter((l) => l === ".koutei/"), [".koutei/"]);
  assert.equal(fs.readFileSync(c.cfg, "utf8"), before);
  const repo = path.join(c.dir, "repo");
  fs.mkdirSync(path.join(repo, ".koutei"), { recursive: true });
  const git = (...a) => spawnSync("git", a, { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: c.cfg, GIT_CONFIG_NOSYSTEM: "1", XDG_CONFIG_HOME: path.join(c.home, ".config") } });
  git("init", "-q");
  assert.equal(git("check-ignore", "-q", ".koutei/").status, 0);
});

test("install uses core.excludesFile when set", { skip: !bash }, (t) => {
  const c = run(t, { gitconfig: "[core]\n\texcludesFile = $DIR/myignore\n" });
  c.install();
  c.install();
  assert.equal(fs.readFileSync(path.join(c.dir, "myignore"), "utf8"), ".koutei/\n");
  assert.equal(fs.existsSync(path.join(c.home, ".config", "git", "ignore")), false);
});
