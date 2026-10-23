import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "setup-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  const fake = path.join(home, "fake.cjs");
  fs.writeFileSync(fake, `
const fs = require('fs'), path = require('path');
const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'git') {
  if (args[0] === 'config') process.exit(0);
  const target = args.at(-1);
  for (const skill of ['skills/engineering/pr','skills/engineering/tdd','skills/playwright-cli','.claude/skills/impeccable']) {
    fs.mkdirSync(path.join(target, skill), {recursive:true});
    fs.writeFileSync(path.join(target, skill, 'SKILL.md'), 'upstream skill');
    fs.writeFileSync(path.join(target, skill, 'reference.md'), 'reference');
  }
} else {
  if (process.env.BAD_CONFIG) process.exit(1);
  const file = path.join(process.env.CODEX_HOME, 'config.toml');
  console.log(JSON.stringify(fs.existsSync(file) && fs.readFileSync(file,'utf8').includes('mcp_servers.atlassian') ? [{name:'atlassian'}] : []));
}
`);
  for (const cmd of ["git", "codex"]) {
    fs.writeFileSync(path.join(bin, cmd), `#!${process.execPath.replaceAll("\\", "/")}\nprocess.argv.splice(2,0,${JSON.stringify(cmd)});require(${JSON.stringify(fake)});`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, `${cmd}.cmd`), `@"${process.execPath}" "${fake}" ${cmd} %*\r\n`);
  }
  const claude = path.join(home, "custom-claude"), codex = path.join(home, "custom-codex");
  return { home, claude, codex, run(extra = {}, install = false) {
    const bash = process.env.E2E_BASH || (process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash");
    return spawnSync(install ? bash : process.execPath, [path.join(root, install ? "install.sh" : "scripts/setup.mjs")], { cwd: home, encoding: "utf8", env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex, PATH: bin + path.delimiter + process.env.PATH, ...extra } });
  } };
}
test("setup installs complete skills in both custom homes and preserves config on rerun", t => {
  const f = fixture(t);
  fs.mkdirSync(f.codex);
  fs.writeFileSync(path.join(f.codex, "config.toml"), '# user comment\nmodel = "mine"\n');
  fs.mkdirSync(f.claude);
  fs.writeFileSync(path.join(f.claude, ".claude.json"), JSON.stringify({ theme: "mine", mcpServers: { other: { command: "mine" } } }));
  const first = f.run();
  assert.equal(first.status, 0, first.stdout + first.stderr);
  for (const dir of [f.claude, f.codex]) for (const skill of ["pr", "tdd", "playwright-cli", "impeccable"]) {
    assert.equal(fs.readFileSync(path.join(dir, "skills", skill, "reference.md"), "utf8"), "reference");
  }
  const config = JSON.parse(fs.readFileSync(path.join(f.claude, ".claude.json")));
  assert.equal(config.theme, "mine");
  assert.equal(config.mcpServers.other.command, "mine");
  assert.equal(config.mcpServers.atlassian.type, "http");
  const file = path.join(f.codex, "config.toml"), before = fs.readFileSync(file, "utf8");
  assert.ok(before.startsWith('# user comment\nmodel = "mine"\n'));
  const second = f.run();
  assert.equal(second.status, 0, second.stderr);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.match(second.stdout, /existing skill or link preserved/);
  assert.match(second.stdout, /codex mcp login atlassian/);
});

test("install.sh creates Koutei links in fresh homes and preserves them on rerun", t => {
  const f = fixture(t);
  const result = f.run({}, true);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const link = path.join(f.claude, "skills", "ticket");
  const original = fs.statSync(link).ino;
  if (process.platform !== "win32") assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.ok(fs.existsSync(path.join(link, "SKILL.md")));
  assert.ok(fs.existsSync(path.join(f.codex, "skills", "prerelease", "SKILL.md")));
  const second = f.run({}, true);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.equal(fs.statSync(link).ino, original);
  assert.match(second.stderr, /existing skill or link preserved/);
});
test("setup preserves occupied skills and malformed config, reporting why", t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.claude, "skills", "pr"), { recursive: true });
  fs.writeFileSync(path.join(f.claude, "skills", "pr", "mine"), "keep");
  fs.writeFileSync(path.join(f.claude, ".claude.json"), "broken json");
  fs.mkdirSync(f.codex);
  fs.writeFileSync(path.join(f.codex, "config.toml"), "broken toml");
  const result = f.run({ BAD_CONFIG: "1" });
  assert.equal(result.status, 1);
  assert.equal(fs.readFileSync(path.join(f.claude, ".claude.json"), "utf8"), "broken json");
  assert.equal(fs.readFileSync(path.join(f.codex, "config.toml"), "utf8"), "broken toml");
  assert.equal(fs.readFileSync(path.join(f.claude, "skills", "pr", "mine"), "utf8"), "keep");
  assert.match(result.stderr, /skip Claude Code Atlassian MCP/);
  assert.match(result.stderr, /skip Codex Atlassian MCP/);
});

test("setup preserves an existing Claude Jira entry without adding a duplicate", t => {
  const f = fixture(t);
  fs.mkdirSync(f.claude);
  const file = path.join(f.claude, ".claude.json");
  const original = '{"mcpServers":{"my-jira":{"command":"mine"}},"user":"keep"}\n';
  fs.writeFileSync(file, original);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(file, "utf8"), original);
  assert.match(result.stdout, /existing Jira entry preserved/);
});
