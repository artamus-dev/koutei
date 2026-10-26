import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/koutei.mjs", import.meta.url));
const files = [".github/pull_request_template.md", ".github/workflows/conventions.yml", "scripts/check-conventions.mjs", "AGENTS.md", "CLAUDE.md", ".koutei/settings.json"];
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
const snapshot = dir => Object.fromEntries(files.map(f => [f, fs.readFileSync(path.join(dir, f), "utf8")]));

function repo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-init-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("init writes every file, uses the given channel, and a rerun changes nothing", t => {
  const dir = repo(t);
  const first = run("init", dir, "--channel", "#reviews");
  assert.equal(first.status, 0, first.stderr);
  const before = snapshot(dir);
  assert.match(before["AGENTS.md"], /^Review channel: #reviews$/m);
  assert.equal(before["CLAUDE.md"], "@AGENTS.md\n");
  assert.equal(JSON.parse(before[".koutei/settings.json"]).completion, "staging");
  assert.match(before[".github/workflows/conventions.yml"], /runs-on: ubuntu-latest/);
  for (const text of Object.values(before)) assert.ok(!text.includes("C0CBSSUEUHJ"));

  const second = run("init", dir);
  assert.equal(second.status, 0, second.stderr);
  assert.doesNotMatch(second.stdout, /^(wrote|updated)/m);
  assert.deepEqual(snapshot(dir), before);
});

test("init appends to existing agent notes once and keeps their content", t => {
  const dir = repo(t);
  fs.writeFileSync(path.join(dir, "AGENTS.md"), "# Mine\n\nReview channel: C123");
  fs.writeFileSync(path.join(dir, "CLAUDE.md"), "Be terse.\n");
  assert.equal(run("init", dir).status, 0);
  assert.match(run("init", dir, "--channel", "#other").stdout, /skip --channel/);
  const agents = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
  assert.ok(agents.startsWith("# Mine\n\nReview channel: C123\n\n## Conventions"), agents);
  assert.equal(agents.match(/Review channel:/g).length, 1);
  assert.equal(agents.match(/^## Conventions/gm).length, 1);
  assert.equal(fs.readFileSync(path.join(dir, "CLAUDE.md"), "utf8"), "Be terse.\n\n@AGENTS.md\n");
});

test("init rejects bad usage and missing directories", t => {
  assert.equal(run().status, 2);
  assert.equal(run("init", "--channel").status, 2);
  assert.equal(run("init", path.join(repo(t), "missing")).status, 1);
});

test("the copied conventions check accepts the template it ships with", t => {
  const dir = repo(t);
  run("init", dir);
  const body = fs.readFileSync(path.join(dir, ".github/pull_request_template.md"), "utf8")
    .replace("<!-- What changes and why, in 1-3 sentences a reviewer can read without opening the ticket. -->", "Adds retries.")
    .replace("Ticket: <!--", "Ticket: KO-1 <!--");
  const check = spawnSync(process.execPath, [path.join(dir, "scripts/check-conventions.mjs"), "--title", "feat(x): y", "--branch", "feat/x"], { encoding: "utf8", env: { ...process.env, PR_BODY: body } });
  assert.equal(check.status, 0, check.stderr);
});
