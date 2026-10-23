// Run against a disposable dashboard: playwright-cli run-code --filename=tests/dashboard-archive.browser.js
async page => {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  await page.reload();
  await page.locator("#rail button[data-ticket]").first().waitFor();
  const before = await page.evaluate(async () => (await (await fetch("/api/events")).json()).events);
  const count = new Set(before.map(e => e.ticket)).size;
  await page.evaluate(() => { window.confirm = message => { window.confirmationText = message; return false; }; });
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  check((await page.evaluate(() => window.confirmationText)).includes(`${count} ticket`), "Confirmation must name ticket count");
  check(JSON.stringify(await page.evaluate(async () => (await (await fetch("/api/events")).json()).events)) === JSON.stringify(before), "Cancel must preserve history");
  await page.evaluate(() => { window.confirm = () => true; });
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll("#rail button[data-ticket]").length === 0);
  check(await page.locator("#updates-list button").count() === 0, "Clear must remove stale notifications");
  await page.getByRole("button", { name: "Archives", exact: true }).click();
  await page.locator("#archives button[data-archive]").first().waitFor();
  await page.locator("#archives button[data-archive]").first().click();
  await page.locator("#receipt.open #receipt-title").waitFor();
  const ticket = await page.locator("#receipt-title").innerText();
  check(before.some(e => e.ticket === ticket), "Archived receipt must show an archived ticket");
  check((await page.locator("#receipt-body").innerText()).includes("Archived · Read-only"), "Archive must be identified as read-only");
  check(await page.locator("#receipt-body .session-copy").count() === 0, "Archived receipt must have no copy action");
  check((await page.locator("#receipt-body details summary").first().innerText()).includes("Event log"), "Archived receipt must retain event history");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Archives", exact: true }).click();
  return "PASS: confirmation count, cancel, clear without reload, archives, read-only details";
}
