import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LINT = fileURLToPath(new URL("../scripts/lint.mjs", import.meta.url));

test("lint checks tracked scripts, handles unusual filenames, and fails for invalid JS and shell", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-lint-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const lint = () => spawnSync(process.execPath, [LINT], { cwd: dir, encoding: "utf8" });
  assert.equal(lint().status, 0);

  const js = "-script.js";
  const mjs = "module ü.mjs";
  const sh = "shell ü.sh";
  fs.writeFileSync(path.join(dir, js), "const valid = true;\n");
  fs.writeFileSync(path.join(dir, mjs), "export default true;\n");
  fs.writeFileSync(path.join(dir, sh), "#!/usr/bin/env bash\ntrue\n");
  execFileSync("git", ["add", "--", js, mjs, sh], { cwd: dir });
  const valid = lint();
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /3\/3 files ok/);

  fs.writeFileSync(path.join(dir, mjs), "const = broken\n");
  fs.writeFileSync(path.join(dir, sh), "if then\n");
  const invalid = lint();
  assert.equal(invalid.status, 1, invalid.stderr);
  assert.match(invalid.stdout, /1\/3 files ok/);
  assert.ok(invalid.stderr.includes(mjs), invalid.stderr);
  assert.ok(invalid.stderr.includes(sh), invalid.stderr);
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-lint-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  fs.mkdirSync(path.join(dir, "dashboard"));
  return {
    dir,
    write: (name, text) => fs.writeFileSync(path.join(dir, name), text),
    lint: () => spawnSync(process.execPath, [LINT], { cwd: dir, encoding: "utf8" }),
  };
}

test("lint checks untracked unignored scripts once and skips ignored ones", (t) => {
  const { dir, write, lint } = fixture(t);
  write("good.mjs", "export default 1;\n");
  execFileSync("git", ["add", "good.mjs"], { cwd: dir });
  write("bad.mjs", "const = broken\n");
  const bad = lint();
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stdout, /1\/2 files ok/);
  assert.ok(bad.stderr.includes("bad.mjs"), bad.stderr);

  write(".gitignore", "bad.mjs\nnode_modules/\n");
  fs.mkdirSync(path.join(dir, "node_modules"));
  fs.writeFileSync(path.join(dir, "node_modules", "dep.js"), "const = broken\n");
  const ignored = lint();
  assert.equal(ignored.status, 0, ignored.stderr);
  assert.match(ignored.stdout, /1\/1 files ok/);
});

test("lint skips tracked files deleted from the worktree", (t) => {
  const { dir, write, lint } = fixture(t);
  write("gone.mjs", "export default 1;\n");
  execFileSync("git", ["add", "gone.mjs"], { cwd: dir });
  fs.rmSync(path.join(dir, "gone.mjs"));
  const result = lint();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /0\/0 files ok/);
});

test("lint reports undefined names and useless escapes", (t) => {
  const { write, lint } = fixture(t);
  write("undef.mjs", "export default res;\n");
  const undef = lint();
  assert.equal(undef.status, 1, undef.stderr);
  assert.match(undef.stderr, /'res' is not defined/);

  write("undef.mjs", "export default 1;\n");
  write("win.mjs", 'export default "C:\\Windows";\n');
  const escape = lint();
  assert.equal(escape.status, 1, escape.stderr);
  assert.match(escape.stderr, /Unnecessary escape character/);
});

test("lint rejects raw control bytes that make source appear binary", (t) => {
  const { write, lint } = fixture(t);
  for (const code of [0, 31]) {
    write("control.mjs", `export default "${String.fromCharCode(code)}";\n`);
    const invalid = lint();
    assert.equal(invalid.status, 1, invalid.stderr);
    assert.match(invalid.stderr, /Unescaped control byte/);
  }
  write("control.mjs", 'export default "\\u0000";\n');
  const valid = lint();
  assert.equal(valid.status, 0, valid.stderr);
});

test("lint accepts Node, browser and standalone browser-script globals in the right files", (t) => {
  const { write, lint } = fixture(t);
  write("node.mjs", 'import path from "node:path";\nexport default [path.join("a", "b"), process.cwd(), "C:\\\\Windows", /\\d/];\n');
  write("dashboard/app.js", "export default () => document.title + window.location.href;\n");
  write("page.browser.js", "async page => { await page.evaluate(() => document.title); };\n");
  const ok = lint();
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /3\/3 files ok/);

  write("dashboard/app.js", "export default () => process.cwd();\n");
  const wrong = lint();
  assert.equal(wrong.status, 1, wrong.stderr);
  assert.match(wrong.stderr, /'process' is not defined/);
});
