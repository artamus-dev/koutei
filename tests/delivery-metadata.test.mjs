import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { normalizeDelivery } from "../skills/ticket/scripts/delivery.mjs";

test("normalizes legacy issue acceptance strings to pending stable snapshots", () => {
  assert.deepEqual(normalizeDelivery({ acceptance: [" First ", "Second"] }).data.acceptance, [
    { id: "AC-1", text: "First", status: "pending", evidence: [] },
    { id: "AC-2", text: "Second", status: "pending", evidence: [] },
  ]);
});

test("rejects unproved passes and resets changed text unless fresh evidence is supplied", () => {
  const previous = [{ id: "AC-1", text: "Before", status: "passed", evidence: [{ label: "test passed" }] }];
  const changed = normalizeDelivery({ acceptance: [{ ...previous[0], text: "After" }] }, previous);
  assert.equal(changed.data.acceptance[0].status, "pending");
  assert.deepEqual(changed.data.acceptance[0].evidence, []);
  assert.equal(normalizeDelivery({ acceptance: [{ id: "AC-1", text: "After", status: "passed", evidence: [] }] }).data.acceptance, undefined);
});

test("changed criteria require a new proof identity regardless of order, duplicates, or object keys", () => {
  const evidence = [{ label: "CI", url: "https://ci.test/run" }, { label: "Report", url: "/reports/result.html" }];
  const previous = [{ id: "AC-1", text: "Before", status: "passed", evidence }];
  const staleProof = [
    [{ url: "/reports/result.html", label: "Report" }, { url: "https://ci.test/run", label: "CI" }],
    [evidence[1], evidence[1], evidence[0]],
    [evidence[0]],
  ];
  for (const entries of staleProof) {
    const changed = normalizeDelivery({ acceptance: [{ id: "AC-1", text: "After", status: "passed", evidence: entries }] }, previous);
    assert.deepEqual(changed.data.acceptance[0], { id: "AC-1", text: "After", status: "pending", evidence: [] });
  }
  const fresh = normalizeDelivery({ acceptance: [{ id: "AC-1", text: "After", status: "passed", evidence: [...staleProof[0], { label: "New CI", url: "http://ci.test/new" }] }] }, previous);
  assert.equal(fresh.data.acceptance[0].status, "passed");
});

test("malformed prior history cannot prevent valid acceptance metadata from being recorded", () => {
  const previous = [null, "raw", 7, { id: null }, { id: " " }, { id: "AC-1", text: "Before", evidence: [null, { label: "CI" }] }];
  const changed = normalizeDelivery({ acceptance: [{ id: "AC-1", text: "After", status: "passed", evidence: [{ label: "CI" }] }] }, previous);
  assert.equal(changed.data.acceptance[0].status, "pending");
  assert.deepEqual(changed.data.acceptance[0].evidence, []);
  assert.deepEqual(changed.diagnostics, []);
});

test("accepts stable IDs in any order and rejects duplicates after trimming", () => {
  const acceptance = [
    { id: "custom-b", text: "B", status: "pending", evidence: [] },
    { id: "AC-1", text: "A", status: "pending", evidence: [] },
  ];
  assert.deepEqual(normalizeDelivery({ acceptance }).data.acceptance, acceptance);
  const duplicate = normalizeDelivery({ acceptance: [acceptance[0], { ...acceptance[1], id: " custom-b " }] });
  assert.equal(duplicate.data.acceptance, undefined);
  assert.deepEqual(duplicate.diagnostics, ["acceptance metadata ignored: invalid snapshot"]);
});

test("invalid evidence URLs cannot prove a pass; restricted report links can", () => {
  const row = { id: "proof", text: "Proof", status: "passed", evidence: [{ label: "result", url: "javascript:alert(1)" }] };
  assert.equal(normalizeDelivery({ acceptance: [row] }).data.acceptance, undefined);
  for (const url of ["https://example.test/result", "http://ci.test/run", "/reports/abc_1.html", "/reports/A-1.md"]) {
    assert.equal(normalizeDelivery({ acceptance: [{ ...row, evidence: [{ label: "result", url }] }] }).data.acceptance[0].status, "passed");
  }
});

test("event.sh preserves prior acceptance and validates metadata without acceptance", t => {
  const bash = process.env.E2E_BASH || (process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash");
  if (spawnSync(bash, ["-c", "true"]).status !== 0) return t.skip(`bash unavailable at ${bash}`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "koutei-delivery-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const event = path.resolve("skills/ticket/scripts/event.sh");
  const home = path.join(root, "home");
  const log = path.join(home, "events", "KO-1.jsonl");
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, `${JSON.stringify({ data: { acceptance: [null, "raw", { id: null }, { id: "stable", text: "Before", status: "passed", evidence: [{ label: "test" }] }] } })}\nmalformed\n`);
  const result = spawnSync(bash, [event, "KO-1", "implement", "ok", "data={\"acceptance\":[{\"id\":\"stable\",\"text\":\"After\",\"status\":\"passed\",\"evidence\":[{\"label\":\"test\"}]}]}"] , {
    env: { ...process.env, KOUTEI_HOME: home }, encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const latest = JSON.parse(fs.readFileSync(log, "utf8").trim().split(/\r?\n/).at(-1));
  assert.equal(latest.data.acceptance[0].status, "pending");
  assert.deepEqual(latest.data.acceptance[0].evidence, []);
  const metadata = { note: "preserved", tokenBudget: { limit: 0 }, release: " " };
  const invalid = spawnSync(bash, [event, "KO-1", "review", "start", `data=${JSON.stringify(metadata)}`], {
    env: { ...process.env, KOUTEI_HOME: home }, encoding: "utf8",
  });
  assert.equal(invalid.status, 0, invalid.stderr);
  const validated = JSON.parse(fs.readFileSync(log, "utf8").trim().split(/\r?\n/).at(-1));
  assert.deepEqual(validated.data, { note: "preserved" });
  assert.match(invalid.stderr, /tokenBudget metadata ignored/);
  assert.match(invalid.stderr, /release metadata ignored/);
});

test("validates optional budgets and releases without discarding unrelated event data", () => {
  const valid = normalizeDelivery({ note: 7, tokenBudget: { limit: 100 }, release: " v1.4.0-rc.1 " });
  assert.deepEqual(valid.data, { note: 7, tokenBudget: { limit: 100, warningPercent: 80 }, release: "v1.4.0-rc.1" });
  const invalid = normalizeDelivery({ tokenBudget: { limit: 0 }, release: " " });
  assert.equal(invalid.data.tokenBudget, undefined);
  assert.equal(invalid.data.release, undefined);
  assert.equal(invalid.diagnostics.length, 2);
});
