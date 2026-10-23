import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeUsage } from "../skills/ticket/scripts/usage.mjs";
import { fold } from "../dashboard/fold.js";

test("Codex includes cached input while Claude reports it separately", () => {
  assert.deepEqual(normalizeUsage({ input_tokens: 100, cached_input_tokens: 40, output_tokens: 20 }, "Codex"), { input: 100, output: 20, cached: 40, cacheWrite: 0, total: 120 });
  assert.deepEqual(normalizeUsage({ usage: { input_tokens: 10, cache_read_input_tokens: 40, cache_creation_input_tokens: 50, output_tokens: 20 } }, "Claude Code"), { input: 100, output: 20, cached: 40, cacheWrite: 50, total: 120 });
  assert.equal(normalizeUsage({ input_tokens: 0, output_tokens: 0 }, "Codex").total, 0);
  for (const raw of [{}, null, { input_tokens: -1, output_tokens: 0 }, { input_tokens: "1", output_tokens: 0 }, { input_tokens: 1, output_tokens: NaN }, { input_tokens: 1, cached_input_tokens: 2, output_tokens: 0 }]) assert.throws(() => normalizeUsage(raw, "Codex"));
});
test("ticket usage replaces repeated snapshots, sums sessions and preserves unknowns", () => {
  const base = { ticket: "TEST-1", stage: "implement", status: "start" };
  const a = normalizeUsage({ input_tokens: 100, output_tokens: 20 }, "Codex");
  const b = normalizeUsage({ input_tokens: 200, output_tokens: 30 }, "Claude Code");
  const events = [
    { ...base, sessionId: "one", reasoning: "high", usage: a },
    { ...base, sessionId: "one", usage: a },
    { ...base, sessionId: "two", usage: b },
    { ...base },
    { ...base, sessionId: "two", usage: { ...b, total: -1 } },
  ].map((e, i) => ({ ...e, ts: new Date(1000 * i).toISOString() }));
  const [ticket] = fold(events);
  assert.equal(ticket.usage.total, 350);
  assert.equal(ticket.reasoning, undefined);
  assert.equal(fold([{ ...base, ts: new Date(0).toISOString() }])[0].usage, undefined);
  assert.equal(fold([{ ...base, ts: new Date(0).toISOString(), sessionId: "__proto__", usage: a }])[0].usage.total, 120);
});
