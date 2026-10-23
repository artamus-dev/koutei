import { test } from "node:test";
import assert from "node:assert/strict";
import { fold, leadTime } from "../dashboard/fold.js";

const event = (second, stage, status, extra = {}) => ({
  ts: `2026-10-23T12:00:${String(second).padStart(2, "0")}Z`,
  ticket: "DEMO-1", stage, status, ...extra,
});
const working = event(0, "implement", "start", { detail: "Building" });
const answer = event(1, "request", "needs", { data: { id: "question-1", kind: "answer" }, detail: "Which region?" });

test("answer requests need attention without moving the workflow, and resolve by ID", () => {
  const events = [working, answer];
  const [waiting] = fold(events);
  assert.equal(waiting.needsYou, true);
  assert.equal(waiting.needsDetail, "Answer: Which region?");
  assert.equal(waiting.stage, "implement");
  assert.equal(waiting.status, "start");
  assert.equal(waiting.detail, "Building");
  assert.equal(waiting.stages.implement.end, null);
  const [resolved] = fold([...events, event(2, "request", "ok", { data: { id: "question-1" } })]);
  assert.equal(resolved.needsYou, false);
  assert.equal(resolved.needsDetail, "");
  assert.deepEqual(resolved.requests, []);
});

test("approval and workflow reasons survive resolution of another request without duplicate tickets", () => {
  const events = [
    event(0, "evidence", "needs", { detail: "Attach screenshots" }),
    answer, answer,
    event(2, "request", "needs", { data: { id: "approval-1", kind: "approval" }, detail: "Approve the migration" }),
    event(3, "request", "ok", { data: { id: "question-1" } }),
  ];
  let tickets = fold(events);
  assert.equal(tickets.filter((t) => t.needsYou).length, 1);
  assert.equal(tickets[0].needsDetail, "Attach screenshots · Approval: Approve the migration");
  assert.equal(tickets[0].requests.length, 1);
  events.push(event(4, "request", "ok", { data: { id: "approval-1" } }));
  tickets = fold(events);
  assert.equal(tickets[0].needsYou, true);
  assert.equal(tickets[0].needsDetail, "Attach screenshots");
  events.push(event(5, "evidence", "ok"));
  assert.equal(fold(events)[0].needsYou, false);
});

test("workflow progress does not clear pending requests, even when the workflow finishes", () => {
  const events = [working, answer, event(2, "done", "ok")];
  assert.equal(fold(events)[0].needsYou, true);
  events.push(event(3, "request", "ok", { data: { id: "unknown" } }));
  assert.equal(fold(events)[0].needsYou, true);
  events.push(event(4, "request", "ok", { data: { id: "question-1" } }));
  assert.equal(fold(events)[0].needsYou, false);
  assert.equal(fold(events)[0].done, true);
});

test("request-only tickets render and repeated IDs update the ask without duplicating it", () => {
  const [ticket] = fold([answer, event(2, "request", "needs", {
    data: { id: "question-1", kind: "answer" }, detail: "Choose a region: <script>east</script>",
  })]);
  assert.equal(ticket.needsYou, true);
  assert.equal(ticket.stage, "classify");
  assert.equal(ticket.stageStart, answer.ts);
  assert.equal(ticket.requests.length, 1);
  assert.equal(ticket.needsDetail, "Answer: Choose a region: <script>east</script>");
});

test("malformed request events do not alter workflow state or create phantom tickets", () => {
  for (const extra of [
    {}, { data: null }, { data: { id: "" } }, { data: { id: "  " } },
    { data: { id: 1, kind: "answer" }, detail: "Choose" },
    { data: { id: "q", kind: "other" }, detail: "Choose" },
    { data: { id: "q", kind: "answer" } },
    { data: { id: "q", kind: "answer" }, detail: " " },
    { data: { id: "q", kind: "answer" }, detail: {} },
  ]) {
    const invalid = event(1, "request", "needs", extra);
    assert.deepEqual(fold([invalid]), []);
    assert.deepEqual(fold([working, invalid]), fold([working]));
  }
  assert.deepEqual(fold([event(1, "request", "wait", { data: { id: "q" } })]), []);
});

test("requests are resolved in timestamp order when events arrive out of order", () => {
  const resolution = event(3, "request", "ok", { data: { id: "question-1" } });
  assert.equal(fold([resolution, answer, working, answer])[0].needsYou, false);
});

test("request activity after completion does not extend workflow lead time", () => {
  const completed = event(2, "done", "ok");
  const request = event(3, "request", "needs", { data: { id: "follow-up", kind: "approval" }, detail: "Approve follow-up" });
  const resolved = event(4, "request", "ok", { data: { id: "follow-up" } });
  for (const events of [[working, completed, request], [working, completed, request, resolved]]) {
    const [ticket] = fold(events);
    assert.equal(leadTime(ticket), 2000);
    assert.equal(ticket.updated, events.at(-1).ts);
  }
});

test("an orphan resolution does not create a ticket", () => {
  assert.deepEqual(fold([event(1, "request", "ok", { data: { id: "unknown" } })]), []);
});
