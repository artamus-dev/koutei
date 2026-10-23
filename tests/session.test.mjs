import { test } from "node:test";
import assert from "node:assert/strict";
import { fold } from "../dashboard/fold.js";

test("ticket details retain the original agent metadata across workflow events", () => {
  const events = [
    { ts: "2026-10-23T12:00:00Z", ticket: "DEMO-1", stage: "classify", status: "start", sessionId: "session-original", model: "example-model", harness: "Codex" },
    { ts: "2026-10-23T12:01:00Z", ticket: "DEMO-1", stage: "implement", status: "start" },
  ];
  const [ticket] = fold(events);
  assert.equal(ticket.sessionId, "session-original");
  assert.equal(ticket.model, "example-model");
  assert.equal(ticket.harness, "Codex");
});

test("a new session does not inherit another session's model or harness", () => {
  const base = { ticket: "DEMO-1", stage: "implement", status: "start" };
  const [ticket] = fold([
    { ...base, ts: "2026-10-23T12:00:00Z", sessionId: "first", model: "first-model", harness: "first-harness" },
    { ...base, ts: "2026-10-23T12:01:00Z", sessionId: "second" },
  ]);
  assert.equal(ticket.sessionId, "second");
  assert.equal(ticket.model, undefined);
  assert.equal(ticket.harness, undefined);
});
