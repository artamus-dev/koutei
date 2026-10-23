// Open the demo dashboard, then run with playwright-cli run-code --filename=tests/sidebar.browser.js.
async page => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(new URL('/', page.url()).href);
  const opener = page.locator('#rail button[data-ticket]').first();
  await opener.waitFor();
  const ticket = await opener.getAttribute('data-ticket');
  const trigger = page.locator(`#rail button[data-ticket="${ticket}"]`).first();
  const sidebar = page.locator('#receipt');
  const backdrop = page.locator('#receipt-backdrop');
  await trigger.click();
  await backdrop.waitFor({ state: 'visible', timeout: 2000 });
  const color = await backdrop.evaluate(el => getComputedStyle(el).backgroundColor);
  if (!/^rgba\(0, 0, 0, 0\.[1-9]/.test(color)) throw new Error(`Expected dark backdrop, got ${color}`);
  await sidebar.locator('#receipt-title').click();
  const details = sidebar.locator('details').first();
  await details.locator('summary').click();
  if (await details.getAttribute('open') === null) throw new Error('Inside interaction failed');
  if (!await sidebar.evaluate(el => el.classList.contains('open'))) throw new Error('Inside click dismissed sidebar');
  await backdrop.click({ position: { x: 10, y: 10 } });
  await backdrop.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('#receipt').inert);
  if (!await trigger.evaluate(el => el === document.activeElement)) throw new Error('Backdrop dismissal did not return focus');
  await trigger.click();
  await backdrop.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await backdrop.waitFor({ state: 'hidden' });
  if (!await trigger.evaluate(el => el === document.activeElement)) throw new Error('Escape did not return focus');
  return 'PASS: dark backdrop, inside interactions, backdrop/Escape dismissal and focus return';
}
