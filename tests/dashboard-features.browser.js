// Run with playwright-cli run-code --filename=tests/dashboard-features.browser.js
async page => {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const now = Date.now();
  const e = (offset, stage, status, extra = {}) => ({ ticket: 'FAKE-1', ts: new Date(now + offset).toISOString(), stage, status, ...extra });
  const events = [e(-600000, 'workspace', 'ok', { title: 'Fake recovery ticket', repo: 'fake/app', branch: 'fake/recovery', worktree: '/fake/work', sessionId: 'fake-session' }), e(-300000, 'implement', 'start'), e(-1000, 'heartbeat', 'start', { sessionId: 'fake-session' })];
  const archived = [e(-600000, 'implement', 'start', { title: 'Archived duplicate', pr: 'https://example.test/pull/321', repo: 'archive/only' }), e(-300000, 'implement', 'fail', { detail: 'Fake failure' })];
  await page.unrouteAll();
  await page.route('**/api/events', route => route.fulfill({ json: { demo: true, events } }));
  await page.route('**/api/archives', route => route.fulfill({ json: { archives: [{ id: 'fake-archive', date: new Date(now).toISOString(), tickets: ['FAKE-1'] }] } }));
  await page.route('**/api/archives/fake-archive', route => route.fulfill({ json: { events: archived } }));
  await page.addInitScript(() => {
    localStorage.clear();
    window.EventSource = class extends EventTarget { constructor() { super(); window.testStream = this; } };
    window.testNotifications = [];
    window.Notification = class {
      static permission = 'granted';
      static async requestPermission() { return this.permission; }
      constructor(title, options) { window.testNotifications.push({ title, ...options }); }
    };
    window.testCopied = '';
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.testCopied = text; } }, configurable: true });
  });
  await page.evaluate(() => history.replaceState(null, "", "/"));
  await page.reload();
  await page.locator('#rail button[data-ticket="FAKE-1"]').click();
  check((await page.locator('#receipt-body').innerText()).includes('Agent connected'), 'Heartbeat should show connected');
  await page.getByRole('button', { name: 'Copy resume prompt', exact: true }).click();
  check((await page.evaluate(() => window.testCopied)).includes('/fake/work'), 'Copy includes worktree');
  check((await page.locator('.time-breakdown').innerText()).includes('Implementation'), 'Timing exists');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Desktop off', exact: true }).click();
  check(await page.evaluate(() => window.testNotifications.length) === 0, 'No initial alert');
  events.push(e(1000, 'review', 'start'));
  await page.evaluate(() => window.testStream.dispatchEvent(new Event('change')));
  await page.waitForFunction(() => document.querySelector('#rail button[data-ticket="FAKE-1"]').textContent.includes('Cross-review') || document.querySelectorAll('#updates-list button').length > 0);
  check(await page.evaluate(() => window.testNotifications.length) === 0, 'Routine stage stays quiet');
  events.push(e(2000, 'request', 'needs', { detail: 'Approve fake plan', data: { id: 'plan', kind: 'approval' } }));
  await page.evaluate(() => window.testStream.dispatchEvent(new Event('change')));
  await page.waitForFunction(() => window.testNotifications.length === 1);
  await page.evaluate(() => window.testStream.dispatchEvent(new Event('change')));
  await page.waitForTimeout(300);
  check(await page.evaluate(() => window.testNotifications.length) === 1, 'Reload does not repeat alert');
  events.push(e(3000, 'request', 'ok', { data: { id: 'plan' } }), e(4000, 'staging', 'ok', { link: 'https://example.test/staging' }));
  await page.evaluate(() => window.testStream.dispatchEvent(new Event('change')));
  await page.waitForFunction(() => window.testNotifications.length === 2);
  events.push(e(5000, 'done', 'ok'));
  await page.evaluate(() => window.testStream.dispatchEvent(new Event('change')));
  await page.waitForTimeout(300);
  check(await page.evaluate(() => window.testNotifications.length) === 2, 'Done does not repeat staging alert');
  await page.getByRole('button', { name: 'Archives', exact: true }).click();
  await page.locator('#archives button[data-archive]').waitFor();
  await page.locator('#q').fill('pull/321');
  check(await page.locator('#archives button[data-archive]').count() === 1, 'Search finds archived PR');
  check(await page.locator('#archives button[data-ticket]').count() === 0, 'Search filters current tickets');
  await page.locator('#archives button[data-archive]').click();
  await page.locator('#receipt-body .r-title').filter({ hasText: 'Archived duplicate' }).waitFor();
  check((await page.locator('#receipt-body').innerText()).includes('Archived duplicate'), 'Duplicate ID opens archived version');
  check(await page.getByRole('button', { name: 'Copy resume prompt' }).count() === 0, 'Archives stay read-only');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('#q').fill('');
  await page.getByRole('button', { name: 'Failed', exact: true }).click();
  check(await page.locator('#archives button[data-archive]').count() === 1, 'Failed archive filter');
  check(await page.locator('#archives button[data-ticket]').count() === 0, 'Failed filter excludes current Done');
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.locator('#f-repo').selectOption('archive/only');
  check(await page.locator('#archives button[data-archive]').count() === 1, 'Archived repo option works');
  await page.locator('#f-repo').selectOption('all');
  await page.waitForTimeout(300);
  check(!(await page.locator("#archives").innerText()).includes("false"), "No boolean text in archives");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: '.playwright-cli/features-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Mobile must not overflow');
  await page.screenshot({ path: '.playwright-cli/features-mobile.png' });
  return 'PASS: resume clipboard, heartbeat, timing, selective notifications and deduplication, archived PR/repo/status search, duplicate IDs, mobile layout';
}


