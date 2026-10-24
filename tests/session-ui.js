// Run against a local dashboard: playwright-cli run-code --filename tests/session-ui.js
async (page) => {
  const origin = await page.evaluate(() => location.origin);
  await page.goto("about:blank");
  await page.unroute("**/api/events");
  const id = "fake-session-<original>-123";
  let metadata = { sessionId: id, model: "example-model", harness: "Codex", reasoning: "high", usage: { input: 1000, output: 200, cached: 400, cacheWrite: 0, total: 1200 } };
  await page.route("**/api/events", route => route.fulfill({ json: { events: [{
    ts: "2026-10-23T12:00:00Z", ticket: "DEMO-SESSION", title: "Session details example",
    stage: "implement", status: "start", ...metadata,
  }] } }));
  await page.addInitScript(() => {
    window.copiedIds = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async id => {
        window.copiedIds.push(id);
        if (window.denyCopy) throw new Error("Denied");
        await new Promise(resolve => { window.finishCopy = resolve; });
      },
    } });
  });
  await page.goto(`${origin}/#DEMO-SESSION`);
  const receipt = page.locator("#receipt");
  await receipt.getByText(id, { exact: true }).waitFor();
  await receipt.getByText("example-model", { exact: true }).waitFor();
  await receipt.getByText("Codex", { exact: true }).waitFor();
  await receipt.getByText("high", { exact: true }).waitFor();
  await receipt.getByText("1,200 total · 1,000 input · 200 output", { exact: true }).waitFor();
  const copy = receipt.getByRole("button", { name: "Copy session ID", exact: true });
  await copy.click();
  if ((await receipt.textContent()).includes("Session ID copied")) throw new Error("Premature success");
  await page.evaluate(() => window.finishCopy());
  await receipt.getByText("Session ID copied", { exact: true }).waitFor();
  if (await page.evaluate(() => window.copiedIds[0]) !== id) throw new Error("ID changed");
  await page.evaluate(() => { window.denyCopy = true; });
  await copy.click();
  await receipt.getByText("Could not copy session ID. Try again.", { exact: true }).waitFor();
  if ((await receipt.textContent()).includes("Session ID copied")) throw new Error("False success");
  for (const sessionId of [undefined, null, "", "   "]) {
    metadata = { sessionId };
    await page.reload();
    await receipt.getByText("Session details example", { exact: true }).waitFor();
    if (await receipt.getByRole("button", { name: "Copy session ID", exact: true }).count()) throw new Error("Broken legacy copy action");
  }
  metadata = { sessionId: id, model: "example-model", harness: "Codex" };
  await page.reload();
  await receipt.getByText(id, { exact: true }).waitFor();
  await page.unroute("**/api/events");
  let review = "not_required";
  await page.route("**/api/events", route => route.fulfill({ json: { events: [{
    ts: "2026-10-23T12:00:00Z", ticket: "DEMO-SESSION", title: "Solo repository example",
    stage: "merge", status: "wait", detail: "Waiting for checks",
    data: { ci: "pending", review, mergeable: "MERGEABLE", draft: "false" },
  }] } }));
  await page.reload();
  await receipt.getByText("Approval not required", { exact: true }).waitFor();
  if (/No approval yet|Approval is stale|Waiting for an approving review/.test(await receipt.textContent())) throw new Error("Solo repository asks for approval");
  review = "changes";
  await page.reload();
  await receipt.getByText("Changes requested", { exact: true }).waitFor();
  review = "none";
  await page.reload();
  await receipt.getByText("No approval yet", { exact: true }).waitFor();
  return "Session display, exact copying, delayed success, failure, and legacy records passed";
}
