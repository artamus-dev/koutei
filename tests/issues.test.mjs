import { test } from "node:test";
import assert from "node:assert/strict";
import { issue, normalize } from "../skills/ticket/scripts/issue.mjs";
const raw = { url: "https://github.com/acme/app/issues/42", title: "Fix it", state: "OPEN", labels: [{ name: "bug" }], body: "## Acceptance criteria\n- [ ] Works\n1. Handles empty input\n## Notes\n- Excluded" };
test("issues normalize repository identity, labels and bounded acceptance criteria", () => {
  assert.deepEqual(normalize(raw), { id: "acme/app#42", title: "Fix it", type: "bug", url: raw.url, status: "OPEN", labels: ["bug"], description: raw.body, acceptance: ["Works", "Handles empty input"], source: "github" });
  for (const [label, type] of [["spike", "spike"], ["investigation", "investigate"], ["enhancement", "feature"]]) assert.equal(normalize({ ...raw, labels: [{ name: label }] }).type, type);
  assert.equal(normalize({ ...raw, body: null }).description, "");
});
test("issue fetch and close use gh and verify closure, with idempotent repeats", () => {
  let state = "OPEN"; const calls = [];
  const run = args => { calls.push(args); if (args[1] === "close") state = "CLOSED"; return JSON.stringify({ ...raw, state }); };
  assert.equal(issue("42", false, run).status, "OPEN");
  assert.equal(calls.length, 1);
  assert.equal(issue(raw.url, true, run).status, "CLOSED");
  issue(raw.url, true, run);
  assert.equal(calls.filter(args => args[1] === "close").length, 1);
  assert.deepEqual(calls[2], ["issue", "close", raw.url, "--reason", "completed"]);
});
test("issue failures remain visible and malformed refs never invoke gh", () => {
  for (const ref of ["", "0", "--help", "acme/app#42", "https://github.com/acme/app/pull/42"]) assert.throws(() => issue(ref, false, () => assert.fail("called gh")), /Expected/);
  assert.throws(() => issue("42", true, () => JSON.stringify(raw)), /not verified/);
  assert.throws(() => issue("42", false, () => { throw new Error("access denied"); }), /access denied/);
  assert.throws(() => normalize({ ...raw, url: "invalid" }), /Invalid/);
});
