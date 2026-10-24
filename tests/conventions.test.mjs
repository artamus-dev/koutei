import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBody, checkBranch, checkCommit, checkTitle } from "../scripts/check-conventions.mjs";

test("PR title ends with the ticket, never carries it in the scope", () => {
  assert.deepEqual(checkTitle("feat(dashboard): add archive view (KO-14)"), []);
  assert.deepEqual(checkTitle("fix: crash on empty log (KO-7)"), []);
  assert.equal(checkTitle("feat(KO-14): add archive view").length, 1);
  assert.equal(checkTitle("feat(KO-14): add archive view (KO-14)").length, 1);
  assert.equal(checkTitle("feat(dashboard): add archive view").length, 1);
  assert.equal(checkTitle("Add archive view (KO-14)").length, 1);
  assert.equal(checkTitle("feat(dashboard): add archive view (KO-14) (#23)").length, 1);
});

test("commits are conventional", () => {
  assert.deepEqual(checkCommit("fix(ticket)!: drop jira"), []);
  assert.deepEqual(checkCommit('Revert "feat: x"'), []);
  assert.equal(checkCommit("updated stuff").length, 1);
  assert.equal(checkCommit("feat:no space").length, 1);
});

test("branches are type/slug", () => {
  assert.deepEqual(checkBranch("feat/acme-app-412-pending-chip"), []);
  assert.equal(checkBranch("t3/ff296e69").length, 1);
  assert.equal(checkBranch("Feature/X").length, 1);
});

test("body needs Summary and Ticket", () => {
  assert.deepEqual(checkBody("## Summary\n\nDoes a thing.\n\nTicket: KO-1 https://x/1\n"), []);
  assert.equal(checkBody("## Summary\n\n\nTicket: KO-1").length, 1);
  assert.equal(checkBody("## Summary\n\nok\n").length, 1);
});
