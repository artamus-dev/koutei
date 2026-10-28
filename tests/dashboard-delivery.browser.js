// Run with playwright-cli run-code --filename=tests/dashboard-delivery.browser.js
async page => {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const base = Date.now() - 600000;
  const e = (ticket, minute, stage, status, extra = {}) => ({ ticket, ts: new Date(base + minute * 60000).toISOString(), stage, status, repo: 'fake/app', ...extra });
  const proof = [{ id: 'AC-1', text: 'Show a safe result', status: 'passed', evidence: [{ label: 'Fake test passed', url: 'https://example.test/proof' }] }, { id: 'AC-2', text: 'Check keyboard use', status: 'pending', evidence: [] }];
  const events = [
    e('FAKE-1', 0, 'classify', 'ok', { title: 'Release candidate', url: 'https://github.com/fake/app/issues/1', data: { acceptance: proof, release: 'v1.0' } }),
    e('FAKE-1', 1, 'implement', 'start', { sessionId: 'fake-1', usage: { input: 45, output: 35, cached: 0, cacheWrite: 0, total: 80 } }),
    e('FAKE-1', 2, 'review', 'start', { data: { attempt: 1 } }),
    e('FAKE-1', 3, 'review', 'fail', { detail: 'Fake regression', link: 'https://example.test/fail/1', data: { attempt: 1, fingerprint: 'regression', head: 'fakehead1' } }),
    e('FAKE-1', 4, 'review', 'start', { data: { attempt: 2 } }),
    e('FAKE-1', 5, 'review', 'fail', { detail: 'Fake regression', link: 'https://example.test/fail/2', data: { attempt: 2, fingerprint: 'regression', head: 'fakehead2' } }),
    e('FAKE-1', 6, 'request', 'needs', { detail: 'Approve fake release', data: { id: 'fake-request', kind: 'approval' } }),
    e('FAKE-2', 0, 'classify', 'ok', { title: 'Dependent ticket', url: 'https://github.com/fake/app/issues/2', data: { release: 'v1.0', dependencies: [{ url: 'https://github.com/fake/app/issues/1', merged: false }], blocked: true } }),
    e('FAKE-3', 0, 'classify', 'ok', { title: 'Other ticket', data: { release: 'v1.0', tokenBudget: { limit: 100 } } }),
    e('FAKE-3', 1, 'request', 'needs', { detail: 'Answer fake question', data: { id: 'other', kind: 'answer' } }),
  ];
  await page.unrouteAll();
  await page.route('**/api/events', route => route.fulfill({ json: { demo: true, events } }));
  await page.route('**/api/archives', route => route.fulfill({ json: { archives: [{ id: 'fake-archive', date: new Date(base).toISOString(), records: [{ id: 'FAKE-1', title: 'Archived release', repo: 'fake/app', branch: '', pr: '', url: '', status: 'ok', type: 'feature', stage: 'classify', done: false, needsYou: false, created: new Date(base).toISOString() }] }] } }));
  await page.route('**/api/archives/fake-archive', route => route.fulfill({ json: { events: [e('FAKE-1', -10, 'classify', 'ok', { title: 'Archived release', data: { acceptance: proof, release: 'old' } })] } }));
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('delivery-test')) { localStorage.clear(); sessionStorage.setItem('delivery-test', '1'); }
    localStorage.setItem('tts.desktop', 'on');
    window.EventSource = class extends EventTarget { constructor() { super(); window.testStream = this; } };
    window.notifications = [];
    window.Notification = class { static permission = 'granted'; constructor(title, options) { window.notifications.push({ title, ...options }); } close() {} };
    window.copied = '';
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } }, configurable: true });
  });
  await page.evaluate(() => { sessionStorage.removeItem('delivery-test'); history.replaceState(null, '', '/'); });
  await page.reload();
  await page.locator('#needs-row [data-ticket="FAKE-1"]').waitFor();
  check((await page.locator('#needs-row [data-ticket]').first().getAttribute('data-ticket')) === 'FAKE-1', 'Needs you ranks downstream impact first');
  check((await page.locator('#needs-row [data-ticket="FAKE-1"]').innerText()).includes('Affects 1 downstream ticket'), 'Impact count appears');
  await page.locator('#needs-row [data-ticket="FAKE-1"]').click();
  const receipt = page.locator('#receipt-body');
  check((await receipt.innerText()).includes('1/2 passed'), 'Acceptance counts appear');
  check(await receipt.locator('a[href="https://example.test/proof"]').count() === 1, 'Proof link is navigable');
  check((await receipt.locator('.failures').innerText()).includes('2 attempts'), 'Repeat count appears');
  check((await receipt.locator('.failures').innerText()).includes('fakehead2'), 'Recorded attempt head appears');
  check((await receipt.locator('.budget').innerText()).includes('No budget set'), 'No recorded budget remains explicit');
  await receipt.locator('[name=limit]').fill('100');
  await receipt.locator('[name=warningPercent]').fill('75');
  await receipt.getByRole('button', { name: 'Save budget' }).click();
  check((await receipt.locator('.budget').innerText()).includes('warning'), 'Local threshold applies to known usage');
  await page.reload();
  await receipt.locator('.budget').waitFor();
  check((await receipt.locator('.budget').innerText()).includes('warning'), 'Live budget survives reload');
  check(await page.evaluate(() => window.notifications.length) === 0, 'Initial warning history stays quiet');
  await receipt.getByRole('button', { name: 'Close' }).click();
  await page.locator('#needs-row [data-ticket="FAKE-3"]').click();
  check((await receipt.locator('.budget').innerText()).includes('Usage unknown'), 'Missing usage stays unknown');
  for (const [minute, total, notifications] of [[7, 79, 0], [8, 80, 1], [9, 90, 1], [10, 100, 2]]) {
    events.push(e('FAKE-3', minute, 'implement', 'start', { sessionId: 'fake-3', usage: { input: total, output: 0, cached: 0, cacheWrite: 0, total } }));
    await page.evaluate(() => window.testStream.dispatchEvent(new Event('change')));
    await page.waitForFunction(used => document.querySelector('.budget').innerText.includes(`${used} / 100`), total);
    check(await page.evaluate(() => window.notifications.length) === notifications, `Budget at ${total} sends only new threshold alerts`);
  }
  await receipt.getByRole('button', { name: 'Close' }).click();
  check((await page.locator('#rail [data-ticket="FAKE-3"]').innerText()).includes('Token budget exceeded'), 'Budget risk is visible on the board');
  await page.locator('#tab-release').click();
  const releases = page.locator('#panel-release');
  check((await releases.innerText()).includes('fake/app · v1.0'), 'Repo and release group appears');
  check((await releases.innerText()).includes('Acceptance proof missing or failed'), 'Blocker details appear');
  check(!(await releases.innerText()).split('\n').includes('false'), 'Release view never renders false placeholders');
  await page.getByRole('searchbox', { name: 'Search tickets' }).fill('FAKE-1');
  check(await releases.locator('button[data-ticket]').count() === 1, 'Release tickets follow search filters');
  check((await releases.innerText()).includes('0/3 ready · 1 matching'), 'Filtered release retains full readiness totals');
  await page.getByRole('searchbox', { name: 'Search tickets' }).fill('');
  await releases.getByRole('button', { name: 'Copy summary' }).click();
  check((await page.evaluate(() => window.copied)).includes('FAKE-1: Blocked'), 'Release summary copies status');
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('blocked'); }; });
  await releases.getByRole('button', { name: 'Copy summary' }).click();
  check(await releases.locator('.release-summary:not([hidden])').count() === 1, 'Copy failure exposes selectable summary');
  await releases.locator('button[data-ticket="FAKE-2"]').click();
  check((await receipt.innerText()).includes('Dependent ticket'), 'Release ticket opens receipt');
  await receipt.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Archives', exact: true }).click();
  await page.locator('#archives button[data-archive]').click();
  await page.waitForFunction(() => document.querySelector('#receipt-body').innerText.includes('Archived release'));
  check((await receipt.locator('.budget').innerText()).includes('No budget set'), 'Archive ignores live override');
  check(await receipt.locator('.budget-form').count() === 0, 'Archive budget is read-only');
  return 'PASS: impact rank, acceptance proof, repeated attempts, local budget, release readiness and copy, archive isolation';
}
