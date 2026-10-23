// Run against a local dashboard: playwright-cli run-code --filename=tests/dashboard-notifications.browser.js
async page => {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const events = [
    { ticket: "TEST-1", title: "First fake ticket", stage: "implement", status: "start", ts: "2026-01-01T10:00:00Z" },
    { ticket: "TEST-2", title: "Second fake ticket", stage: "implement", status: "start", ts: "2026-01-01T10:00:00Z" },
  ];
  await page.route("**/api/events", route => route.fulfill({ json: { demo: true, events } }));
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      constructor() { super(); window.testStream = this; }
    };
  });
  await page.reload();
  await page.locator('#rail button[data-ticket="TEST-1"]').waitFor();
  check(await page.locator("#updates-list button").count() === 0, "Initial history must not ping");
  events.push({ ticket: "TEST-1", stage: "review", status: "needs", detail: "Review the fake patch", ts: "2026-01-01T10:01:00Z" });
  await page.evaluate(() => window.testStream.dispatchEvent(new Event("change")));
  const first = page.locator('#updates-list button[data-ticket="TEST-1"]').first();
  await first.waitFor({ timeout: 3000 });
  const text = await first.innerText();
  for (const part of ["TEST-1", "First fake ticket", "Cross-review", "Needs you", "Review the fake patch"]) check(text.includes(part), `Missing notification detail: ${part}`);
  await page.waitForTimeout(1400);
  check(await first.isVisible(), "Notification must outlast the card highlight");
  await first.click();
  check(await page.locator("#receipt-title").innerText() === "TEST-1", "Notification must open its ticket");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  events.push(
    { ticket: "TEST-1", stage: "review", status: "ok", detail: "Fake review passed", ts: "2026-01-01T10:02:00Z" },
    { ticket: "TEST-2", stage: "evidence", status: "needs", detail: "Attach fake screenshots", ts: "2026-01-01T10:02:00Z" },
  );
  await page.evaluate(() => window.testStream.dispatchEvent(new Event("change")));
  await page.waitForFunction(() => document.querySelectorAll("#updates-list button").length === 3);
  const second = page.locator('#updates-list button[data-ticket="TEST-2"]');
  check((await second.innerText()).includes("Attach fake screenshots"), "Second ticket must keep its reason");
  check((await first.innerText()).includes("Fake review passed"), "First ticket must keep its latest reason");
  check((await page.locator('#updates-list button[data-ticket="TEST-1"]').nth(1).innerText()).includes("Review the fake patch"), "Earlier reasons must remain unchanged");
  await second.click();
  check(await page.locator("#receipt-title").innerText() === "TEST-2", "Concurrent update must open its own ticket");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() => window.testStream.dispatchEvent(new Event("change")));
  await page.waitForTimeout(300);
  check(await page.locator("#updates-list button").count() === 3, "Unchanged reload must not duplicate notifications");
  events.push({ ticket: "TEST-1", stage: "request", status: "needs", data: { id: "fake-question", kind: "answer" }, detail: "Choose a fake region <script>unsafe()</script>", ts: "2026-01-01T10:03:00Z" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("tab", { name: "List", exact: true }).click();
  await page.evaluate(() => window.testStream.dispatchEvent(new Event("change")));
  await page.waitForFunction(() => document.querySelectorAll("#updates-list button").length === 4);
  check((await first.innerText()).includes("Answer: Choose a fake region <script>unsafe()</script>"), "Request notification must show the actionable reason as plain text");
  await first.click();
  check(await page.locator("#receipt-title").innerText() === "TEST-1", "Request notification must open its ticket in List view");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("tab", { name: "Rail", exact: true }).click();
  for (let i = 0; i < 105; i++) events.push({ ticket: `BURST-${i}`, title: "Fake burst ticket", stage: "implement", status: "start", ts: "2026-01-01T10:04:00Z" });
  await page.evaluate(() => window.testStream.dispatchEvent(new Event("change")));
  await page.locator('#updates-list button[data-ticket="BURST-0"]').waitFor();
  check(await page.locator("#updates-list button").count() === 100, "Recent notifications must stay bounded in a long-running tab");
  check(await page.locator('#updates-list button[data-ticket="TEST-1"]').count() === 0, "Oldest notifications must be pruned first");
  return "PASS: single ping, persistent source, concurrent cards, direct open, immutable reasons, no duplicate reload";
}
