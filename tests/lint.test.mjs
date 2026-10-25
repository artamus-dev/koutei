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
  fs.writeFileSync(path.join(dir, "untracked.mjs"), "const = broken\n");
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
