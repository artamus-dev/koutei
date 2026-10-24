import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fwd = (p) => p.replace(/\\/g, "/");
const FAKES = path.join(ROOT, "tests", "fakes");
const SCRIPT = fwd(path.join(ROOT, "skills", "ticket", "scripts", "wait-pr.sh"));
function findBash() {
  const candidates = [process.env.E2E_BASH, "bash", "C:/Program Files/Git/bin/bash.exe", "C:/Program Files/Git/usr/bin/bash.exe"].filter(Boolean);
  for (const candidate of candidates) {
    const result = spawnSync(candidate, ["-c", "uname -s"], { encoding: "utf8" });
    if (result.status === 0 && (process.platform !== "win32" || /MSYS|MINGW|CYGWIN/.test(result.stdout))) return candidate;
  }
}
const BASH = findBash();
const HAS_JQ = spawnSync("jq", ["--version"]).status === 0;
const SKIP = !BASH ? "bash not found (set E2E_BASH)" : !HAS_JQ ? "jq not found: the fake gh needs it for --jq" : false;
try { fs.chmodSync(path.join(FAKES, "gh"), 0o755); } catch {}

test("wait-pr reads all review pages before deciding the latest review", { skip: SKIP }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wait-pr-reviews-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const statePath = path.join(dir, "gh-state.json");
  const base = (state, at, commit) => ({ user: { login: "reviewer" }, state, submitted_at: at, commit_id: commit });
  const reviews = Array.from({ length: 100 }, (_, i) => base("COMMENTED", `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00Z`, ""));
  reviews[0] = base("APPROVED", "2026-01-01T00:00:00Z", "a".repeat(40));

  const run = (laterState, noApproval = false, conclusion = "SUCCESS") => {
    const snapshot = { url: "https://github.com/acme/app/pull/1", state: "OPEN", isDraft: false, mergeable: "MERGEABLE", headRefOid: "a".repeat(40), statusCheckRollup: [{ conclusion }], reviews: [...reviews, base(laterState, "2026-02-01T00:00:00Z", "a".repeat(40))] };
    fs.writeFileSync(statePath, JSON.stringify({ repo: { nameWithOwner: "acme/app" }, prSequence: [snapshot] }));
    const env = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (/^(path|node_test_context|tts_gh|poll_seconds|ticket)$/i.test(key)) continue;
      env[key] = value;
    }
    return spawnSync(BASH, [SCRIPT, snapshot.url, "--timeout", "0", ...(noApproval ? ["--no-approval"] : [])], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...env, PATH: `${fwd(FAKES)}${path.delimiter}${process.env.PATH ?? process.env.Path ?? ""}`, POLL_SECONDS: "0", KOUTEI_NO_BROWSER: "1", FAKE_GH_STATE: fwd(statePath) },
    });
  };

  const changes = run("CHANGES_REQUESTED");
  assert.equal(changes.status, 1, changes.stderr);
  assert.match(changes.stderr, /review=changes/);
  assert.match(changes.stderr, /Changes requested/);

  const dismissed = run("DISMISSED");
  assert.equal(dismissed.status, 2, dismissed.stderr);
  assert.match(dismissed.stderr, /review=none/);

  const waivedChanges = run("CHANGES_REQUESTED", true);
  assert.equal(waivedChanges.status, 1, waivedChanges.stderr);
  assert.match(waivedChanges.stderr, /review=changes/);
  assert.match(waivedChanges.stderr, /Changes requested/);

  for (const conclusion of ["SKIPPED", "NEUTRAL"]) {
    const noSuccessfulCheck = run("APPROVED", false, conclusion);
    assert.equal(noSuccessfulCheck.status, 2, noSuccessfulCheck.stderr);
    assert.match(noSuccessfulCheck.stderr, /ci=pending/);
  }
});
