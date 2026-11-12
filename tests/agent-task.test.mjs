import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const tool = fileURLToPath(new URL("../scripts/agent-task.mjs", import.meta.url));
const SESSION = "11111111-1111-4111-8111-111111111111";

function repo(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-task-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
  fs.writeFileSync(path.join(dir, "b.txt"), "two\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  return dir;
}
function run(cwd, args, input) {
  const r = spawnSync(process.execPath, [tool, ...args], { cwd, input, encoding: "utf8" });
  const text = r.status === 0 || r.status === 3 ? r.stdout : r.stderr;
  return { code: r.status, out: text ? JSON.parse(text) : null };
}
const begin = (cwd, id, extra = [], provider = "codex", model = "gpt-x") =>
  run(cwd, ["begin", "--session", SESSION, "--id", id, "--provider", provider, "--model", model, "--paths", "a.txt", ...extra]);
const record = (cwd, id, payload, extra = []) =>
  run(cwd, ["record", "--session", SESSION, "--id", id, ...extra], JSON.stringify(payload));

test("partial edits are captured when the task fails with no handoff", (t) => {
  const cwd = repo(t);
  assert.equal(begin(cwd, "t1").code, 0);
  fs.writeFileSync(path.join(cwd, "a.txt"), "partial\n");
  fs.writeFileSync(path.join(cwd, "b.txt"), "not owned\n");
  const r = record(cwd, "t1", { structuredContent: { status: "failed", taskId: "task-1", error: "tool crashed" } });
  assert.equal(r.code, 0);
  assert.equal(r.out.status, "failed");
  assert.deepEqual(r.out.changed, ["a.txt"]);
  assert.equal(r.out.quotaUnavailable, false);
  const full = run(cwd, ["show", "--session", SESSION, "--id", "t1"]).out;
  assert.equal(full.paths[0].before.length, 64);
  assert.equal(full.changed[0].after.length, 64);
  assert.equal(fs.readFileSync(path.join(cwd, "a.txt"), "utf8"), "partial\n");
});

test("quota failure blocks repeat begin for that provider/model only; other model stays available", (t) => {
  const cwd = repo(t);
  begin(cwd, "q1");
  const r = record(cwd, "q1", { status: "failed", taskId: "k1", error: "You\u2019ve hit your usage limit. Try later." });
  assert.equal(r.out.quotaUnavailable, true);
  const again = begin(cwd, "q2");
  assert.equal(again.code, 3);
  assert.equal(again.out.status, "unavailable");
  assert.equal(begin(cwd, "q3", [], "codex", "gpt-y").code, 0);
  assert.equal(begin(cwd, "q4", [], "claude", "gpt-x").code, 0);
  const shown = run(cwd, ["show", "--session", SESSION]).out;
  assert.deepEqual(shown.unavailable.map((u) => `${u.provider}/${u.model}`), ["codex/gpt-x"]);
  for (const phrase of ["Selected model is at capacity", "insufficient_quota"]) {
    const id = `p-${phrase.length}`;
    begin(cwd, id, [], "other", `m-${id}`);
    assert.equal(record(cwd, id, { status: "failed", error: phrase }).out.quotaUnavailable, true);
  }
});

test("a new session resets quota state", (t) => {
  const cwd = repo(t);
  begin(cwd, "q1");
  record(cwd, "q1", { status: "failed", error: "insufficient_quota" });
  const other = run(cwd, ["begin", "--session", "22222222-2222-4222-8222-222222222222", "--id", "q1", "--provider", "codex", "--model", "gpt-x", "--paths", "a.txt"]);
  assert.equal(other.code, 0);
});

test("an observed future reset blocks new work and is exposed to the caller", (t) => {
  const cwd = repo(t);
  begin(cwd, "future");
  const resetAt = "2999-11-11T19:10:00+08:00";
  record(cwd, "future", { structuredContent: { status: "failed", failure: { class: "usage_limit", message: "Claude API rate limit reached.", resetAt } } });
  const again = begin(cwd, "blocked");
  assert.equal(again.code, 3);
  assert.equal(again.out.resetAt, "2999-11-11T11:10:00.000Z");
  assert.equal(run(cwd, ["show", "--session", SESSION]).out.unavailable[0].resetAt, again.out.resetAt);
});

test("a known expired reset permits a fresh task without changing the failed receipt", (t) => {
  const cwd = repo(t);
  const begun = begin(cwd, "expired");
  record(cwd, "expired", { status: "failed", error: "insufficient_quota", resetAt: "2000-01-01T00:00:00Z" });
  const receipt = fs.readFileSync(begun.out.receipt, "utf8");
  assert.equal(begin(cwd, "retry").code, 0);
  assert.deepEqual(run(cwd, ["show", "--session", SESSION]).out.unavailable, []);
  assert.equal(fs.readFileSync(begun.out.receipt, "utf8"), receipt);
  record(cwd, "retry", { status: "failed", failure: { class: "usage_limit" } });
  assert.equal(begin(cwd, "reblocked").code, 3);
});

test("show includes active quota blocks after fifty expired records", (t) => {
  const cwd = repo(t);
  const begun = begin(cwd, "active");
  record(cwd, "active", { status: "failed", failure: { class: "usage_limit" } });
  const quotaDir = path.join(path.dirname(path.dirname(begun.out.receipt)), "quota");
  for (let i = 0; i < 50; i++) {
    fs.writeFileSync(path.join(quotaDir, `!expired-${i}.json`), JSON.stringify({
      provider: "expired", model: `model-${i}`, resetAt: "2000-01-01T00:00:00Z",
    }));
  }
  const shown = run(cwd, ["show", "--session", SESSION]);
  assert.equal(shown.code, 0);
  assert.deepEqual(shown.out.unavailable.map((q) => `${q.provider}/${q.model}`), ["codex/gpt-x"]);
  assert.equal(begin(cwd, "blocked").code, 3);
});

test("missing, malformed and timezone-free reset values stay blocked", (t) => {
  const cwd = repo(t);
  for (const [i, resetAt] of [undefined, "soon", "2000-01-01T00:00:00", "2026-02-30T00:00:00Z", 0].entries()) {
    const model = `reset-${i}`;
    begin(cwd, `unknown-${i}`, [], "claude", model);
    assert.equal(record(cwd, `unknown-${i}`, { status: "failed", failure: { class: "usage_limit", resetAt } }).out.quotaUnavailable, true);
    const next = begin(cwd, `again-${i}`, [], "claude", model);
    assert.equal(next.code, 3);
    assert.equal(next.out.resetAt, null);
  }
});

test("late quota results preserve stronger active blocks", (t) => {
  const future = "2999-01-01T00:00:00.000Z";
  for (const [first, second, expected] of [
    [future, "2000-01-01T00:00:00Z", future],
    [undefined, future, null],
    ["2998-01-01T00:00:00Z", future, future],
  ]) {
    const cwd = repo(t);
    begin(cwd, "early");
    begin(cwd, "late");
    record(cwd, "early", { status: "failed", failure: { class: "usage_limit", resetAt: first } });
    record(cwd, "late", { status: "failed", failure: { class: "usage_limit", resetAt: second } });
    const retry = begin(cwd, "retry");
    assert.equal(retry.code, 3);
    assert.equal(retry.out.resetAt, expected);
  }
});

test("an explicit observed reset can accompany a text-only Claude limit", (t) => {
  const cwd = repo(t);
  begin(cwd, "claude-limit", [], "claude", "opus");
  const r = record(cwd, "claude-limit", { status: "failed", error: "You've hit your 5-hour limit" }, ["--reset-at", "2000-01-01T00:00:00Z"]);
  assert.equal(r.out.quotaUnavailable, true);
  assert.equal(begin(cwd, "after-reset", [], "claude", "opus").code, 0);
  assert.equal(begin(cwd, "not-a-failure").code, 0);
  assert.equal(record(cwd, "not-a-failure", { status: "completed", failure: { class: "usage_limit", resetAt: "2999-01-01T00:00:00Z" } }).out.quotaUnavailable, false);
  assert.equal(begin(cwd, "still-available").code, 0);
});

test("regular failures do not block and quota text on non-failed status is ignored", (t) => {
  const cwd = repo(t);
  begin(cwd, "f1");
  assert.equal(record(cwd, "f1", { status: "failed", error: "rate limit exceeded, tests failed" }).out.quotaUnavailable, false);
  assert.equal(begin(cwd, "f2").code, 0);
  assert.equal(record(cwd, "f2", { status: "completed", summary: "mentions insufficient_quota docs" }).out.quotaUnavailable, false);
  assert.equal(begin(cwd, "f3").code, 0);
});

test("stable id retry reuses the initial snapshot; creation then terminal records progress", (t) => {
  const cwd = repo(t);
  const first = begin(cwd, "s1");
  const receipt = fs.readFileSync(first.out.receipt, "utf8");
  fs.writeFileSync(path.join(cwd, "a.txt"), "changed\n");
  const retry = begin(cwd, "s1");
  assert.equal(retry.out.reused, true);
  assert.equal(fs.readFileSync(first.out.receipt, "utf8"), receipt);
  assert.equal(record(cwd, "s1", { status: "queued", taskId: "T-9" }).out.status, "queued");
  assert.equal(record(cwd, "s1", { status: "running", taskId: "T-9", options: { effort: "max" } }).out.options.effort, "max");
  const done = record(cwd, "s1", { structuredContent: { status: "completed", taskId: "T-9", summary: "ok" } });
  assert.deepEqual(done.out.changed, ["a.txt"]);
  assert.equal(record(cwd, "s1", { status: "completed", taskId: "T-9" }).out.reused, true);
  assert.notEqual(record(cwd, "s1", { status: "failed", taskId: "T-9" }).code, 0);
  assert.notEqual(record(cwd, "s1", { status: "completed", taskId: "T-other" }).code, 0);
});

test("provider/model mismatches are rejected", (t) => {
  const cwd = repo(t);
  begin(cwd, "m1");
  assert.notEqual(begin(cwd, "m1", [], "codex", "gpt-y").code, 0);
  assert.notEqual(begin(cwd, "m1", [], "claude", "gpt-x").code, 0);
  assert.notEqual(record(cwd, "m1", { status: "running", taskId: "x", model: "gpt-y" }).code, 0);
  assert.notEqual(record(cwd, "m1", { status: "running", taskId: "x" }, ["--provider", "claude"]).code, 0);
  assert.equal(record(cwd, "m1", { status: "running", taskId: "x" }, ["--provider", "codex", "--model", "gpt-x"]).code, 0);
});

test("parallel begins and records do not lose updates", async (t) => {
  const cwd = repo(t);
  const exec = (args, input) => new Promise((resolve) => {
    const p = spawn(process.execPath, [tool, ...args], { cwd });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.on("close", (code) => resolve({ code, out }));
    p.stdin.end(input);
  });
  const ids = Array.from({ length: 6 }, (_, i) => `par${i}`);
  const begun = await Promise.all(ids.map((id, i) => exec(["begin", "--session", SESSION, "--id", id, "--provider", "codex", "--model", `m${i % 2}`, "--paths", "a.txt"])));
  assert.ok(begun.every((r) => r.code === 0));
  const recorded = await Promise.all(ids.map((id) => exec(["record", "--session", SESSION, "--id", id], JSON.stringify({ status: "failed", error: "insufficient_quota" }))));
  assert.ok(recorded.every((r) => r.code === 0));
  const shown = run(cwd, ["show", "--session", SESSION]).out;
  assert.equal(shown.tasks.length, 6);
  assert.ok(shown.tasks.every((x) => x.status === "failed"));
  assert.equal(shown.unavailable.length, 2);
});

test("traversal, symlink, bad identifiers and wrong cwd are rejected", (t) => {
  const cwd = repo(t);
  const base = ["begin", "--session", SESSION, "--id", "x", "--provider", "codex", "--model", "m"];
  for (const bad of ["../a.txt", "/etc/passwd", "C:\\x", ".git/config", "a/../../b", "sub//f"]) {
    assert.notEqual(run(cwd, [...base, "--paths", bad]).code, 0, bad);
  }
  fs.mkdirSync(path.join(cwd, "d"));
  try {
    fs.symlinkSync(os.tmpdir(), path.join(cwd, "link"), "junction");
    assert.notEqual(run(cwd, [...base, "--paths", "link/x"]).code, 0);
  } catch { /* symlink creation not permitted here */ }
  assert.notEqual(run(cwd, [...base, "--paths", "d"]).code, 0);
  assert.notEqual(run(cwd, ["begin", "--session", "../x", "--id", "x", "--provider", "codex", "--model", "m", "--paths", "a.txt"]).code, 0);
  assert.notEqual(run(cwd, ["begin", "--session", SESSION, "--id", "a/b", "--provider", "codex", "--model", "m", "--paths", "a.txt"]).code, 0);
  assert.notEqual(run(cwd, ["begin", "--session", SESSION, "--id", "x", "--provider", "co dex", "--model", "m", "--paths", "a.txt"]).code, 0);
  fs.mkdirSync(path.join(cwd, "sub"));
  assert.match(run(path.join(cwd, "sub"), [...base, "--paths", "a.txt"]).out.error, /worktree root/);
});

test("a task cannot be recorded from another worktree", (t) => {
  const cwd = repo(t);
  const other = path.join(path.dirname(cwd), `${path.basename(cwd)}-wt`);
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  assert.equal(spawnSync("git", ["worktree", "add", "-q", "-b", "other", other], { cwd }).status, 0);
  begin(cwd, "w1");
  const r = record(fs.realpathSync(other), "w1", { status: "failed", error: "x" });
  assert.notEqual(r.code, 0);
  assert.match(r.out.error, /No begun task/);
  assert.equal(record(cwd, "w1", { status: "failed", error: "x" }).code, 0);
});

test("explicit handoff is hashed, read-only and never overwritten", (t) => {
  const cwd = repo(t);
  const handoff = path.join(cwd, ".git", "handoffs", "claude-abc.md");
  fs.mkdirSync(path.dirname(handoff), { recursive: true });
  fs.writeFileSync(handoff, "Handoff path: x\n");
  const stat = fs.statSync(handoff);
  assert.notEqual(begin(cwd, "h1", ["--handoff", "relative.md"]).code, 0);
  assert.notEqual(begin(cwd, "h1", ["--handoff", path.join(cwd, "missing.md")]).code, 0);
  assert.equal(begin(cwd, "h1", ["--handoff", handoff]).code, 0);
  fs.appendFileSync(handoff, "child edit\n");
  const edited = fs.readFileSync(handoff, "utf8");
  const r = record(cwd, "h1", { status: "completed", taskId: "h" });
  assert.equal(r.out.handoff.path, handoff);
  assert.equal(r.out.handoff.changed, true);
  assert.equal(fs.readFileSync(handoff, "utf8"), edited);
  assert.ok(stat.size < fs.statSync(handoff).size);
  begin(cwd, "h2", ["--handoff", handoff]);
  assert.notEqual(record(cwd, "h2", { status: "completed", taskId: "h" }, ["--handoff", path.join(cwd, "a.txt")]).code, 0);
});

test("record bounds input, rejects binary and bad status, writes sanitized trace only on request", (t) => {
  const cwd = repo(t);
  begin(cwd, "b1");
  assert.match(run(cwd, ["record", "--session", SESSION, "--id", "b1"], "x".repeat((1 << 20) + 10)).out.error, /exceeds 1 MiB/);
  assert.match(run(cwd, ["record", "--session", SESSION, "--id", "b1"], Buffer.from([0x7b, 0, 0x7d])).out.error, /binary/);
  assert.notEqual(record(cwd, "b1", { status: "weird" }).code, 0);
  const trace = path.join(cwd, "..", `${path.basename(cwd)}-trace.json`);
  t.after(() => fs.rmSync(trace, { force: true }));
  const blob = "A".repeat(5000);
  const r = record(cwd, "b1", { status: "completed", taskId: "b", content: [{ type: "image", data: blob }] }, ["--trace", trace]);
  assert.equal(r.code, 0);
  const traced = fs.readFileSync(trace, "utf8");
  assert.ok(!traced.includes(blob));
  const receipt = fs.readFileSync(run(cwd, ["show", "--session", SESSION, "--id", "b1"]).out && begin(cwd, "b1").out.receipt, "utf8");
  assert.ok(!receipt.includes(blob));
  assert.ok(r.out.summary.length <= 500);
});

test("an existing trace fails as JSON before quota or receipt change; a new trace succeeds", (t) => {
  const cwd = repo(t);
  begin(cwd, "tr1");
  const trace = path.join(cwd, "..", `${path.basename(cwd)}-existing-trace.json`);
  const fresh = path.join(cwd, "..", `${path.basename(cwd)}-fresh-trace.json`);
  t.after(() => { fs.rmSync(trace, { force: true }); fs.rmSync(fresh, { force: true }); });
  fs.writeFileSync(trace, "keep");
  const quotaFailure = { status: "failed", taskId: "q", error: "You’ve hit your usage limit" };
  const before = run(cwd, ["show", "--session", SESSION, "--id", "tr1"]).out;
  const r = record(cwd, "tr1", quotaFailure, ["--trace", trace]);
  assert.equal(r.code, 1);
  assert.match(r.out.error, /--trace destination already exists/);
  assert.equal(fs.readFileSync(trace, "utf8"), "keep");
  assert.deepEqual(run(cwd, ["show", "--session", SESSION, "--id", "tr1"]).out, before);
  assert.deepEqual(run(cwd, ["show", "--session", SESSION]).out.unavailable, []);
  assert.equal(record(cwd, "tr1", quotaFailure, ["--trace", fresh]).code, 0);
  assert.ok(fs.existsSync(fresh));
  assert.equal(run(cwd, ["show", "--session", SESSION]).out.unavailable.length, 1);
});

const REAL_ID ="node:delegated-task:command%3Amcp%3A9c08ccf0-2017-4bfc-b93b-2cdde9e6d4c1%3Adelegate-task%3Aretro-task-receipts-f92d28-20261027-r1";

test("real T3 creation result round-trips: opaque id, option array, waiting/interrupted", (t) => {
  const cwd = repo(t);
  begin(cwd, "r1", [], "claudeAgent", "claude-sonnet-5-5");
  const created = record(cwd, "r1", { structuredContent: { taskId: REAL_ID, status: "running", providerInstanceId: "claudeAgent", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "medium" }] } });
  assert.equal(created.code, 0);
  assert.equal(created.out.taskId, REAL_ID);
  assert.deepEqual(created.out.options, { effort: "medium" });
  assert.equal(record(cwd, "r1", { status: "waiting", taskId: REAL_ID }).out.status, "waiting");
  fs.writeFileSync(path.join(cwd, "a.txt"), "partial\n");
  const stopped = record(cwd, "r1", { status: "interrupted", taskId: REAL_ID, summary: "stopped" });
  assert.equal(stopped.out.status, "interrupted");
  assert.deepEqual(stopped.out.changed, ["a.txt"]);
  assert.deepEqual(stopped.out.options, { effort: "medium" });
  assert.equal(stopped.out.quotaUnavailable, false);

  begin(cwd, "r2", [], "codex", "gpt-x");
  const two = record(cwd, "r2", { status: "running", taskId: `${REAL_ID}${"%3A".repeat(1400)}`.slice(0, 4096), options: [{ id: "reasoningEffort", value: "medium" }, { id: "serviceTier", value: "default" }] });
  assert.deepEqual(two.out.options, { reasoningEffort: "medium", serviceTier: "default" });
  assert.equal(two.out.taskId.length, 4096);
  assert.equal(record(cwd, "r2", { status: "completed", taskId: two.out.taskId }).code, 0);
  assert.equal(fs.readdirSync(path.join(cwd, ".git", "agent-tasks", SESSION, "tasks")).sort().join(), "r1.json,r2.json");

  begin(cwd, "r3");
  assert.notEqual(record(cwd, "r3", { status: "running", taskId: "x".repeat(4097) }).code, 0);
  assert.notEqual(record(cwd, "r3", { status: "running", taskId: "a\nb" }).code, 0);
  assert.notEqual(record(cwd, "r3", { status: "running", taskId: "x", options: [{ id: "e", value: { n: 1 } }] }).code, 0);
});

test("an aged lock is never stolen; the wait fails closed naming the lock", (t) => {
  const cwd = repo(t);
  const lock = path.join(cwd, ".git", "agent-tasks", SESSION, "locks", "task-l1.lock");
  fs.mkdirSync(lock, { recursive: true });
  const old = new Date(Date.now() - 3600_000);
  fs.utimesSync(lock, old, old);
  const r = spawnSync(process.execPath, [tool, "begin", "--session", SESSION, "--id", "l1", "--provider", "codex", "--model", "m", "--paths", "a.txt"], { cwd, encoding: "utf8", env: { ...process.env, AGENT_TASK_LOCK_WAIT_MS: "200" } });
  assert.equal(r.status, 1);
  assert.ok(JSON.parse(r.stderr).error.includes(lock));
  assert.ok(fs.existsSync(lock));
});

test("parallel records for the same id are idempotent", async (t) => {
  const cwd = repo(t);
  begin(cwd, "same");
  const exec = () => new Promise((resolve) => {
    const p = spawn(process.execPath, [tool, "record", "--session", SESSION, "--id", "same"], { cwd });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.on("close", (code) => resolve({ code, out: JSON.parse(out) }));
    p.stdin.end(JSON.stringify({ status: "failed", taskId: REAL_ID, error: "boom" }));
  });
  const results = await Promise.all([exec(), exec(), exec(), exec()]);
  assert.ok(results.every((r) => r.code === 0 && r.out.status === "failed"));
  assert.equal(results.filter((r) => !r.out.reused).length, 1);
});

test("handoff may be attached after begin, even to a failed receipt, then is bound", (t) => {
  const cwd = repo(t);
  const handoff = path.join(cwd, ".git", "handoffs", "child.md");
  const other = path.join(cwd, "b.txt");
  begin(cwd, "late");
  fs.writeFileSync(path.join(cwd, "a.txt"), "partial\n");
  const failed = record(cwd, "late", { status: "failed", taskId: "T", error: "boom" });
  assert.equal(failed.out.handoff, null);
  assert.deepEqual(failed.out.changed, ["a.txt"]);
  fs.mkdirSync(path.dirname(handoff), { recursive: true });
  fs.writeFileSync(handoff, "child handoff\n");
  const attached = record(cwd, "late", { status: "failed", taskId: "T" }, ["--handoff", handoff]);
  assert.equal(attached.out.handoff.path, handoff);
  const stored = run(cwd, ["show", "--session", SESSION, "--id", "late"]).out;
  assert.equal(stored.handoff.after.length, 64);
  assert.deepEqual(stored.changed.map((c) => c.path), ["a.txt"]);
  assert.notEqual(record(cwd, "late", { status: "failed", taskId: "T" }, ["--handoff", other]).code, 0);
  assert.equal(fs.readFileSync(handoff, "utf8"), "child handoff\n");
  fs.rmSync(handoff);
  assert.equal(record(cwd, "late", { status: "failed", taskId: "T" }, ["--handoff", handoff]).code, 1);
});
