import { expect, test, type Browser, type Page } from './site';

const T = 'de300000-0000-4000-8000-000000000001', EMP = 'de300000-0000-4000-8000-000000000013', SHOTS = process.env.SHOTS;
const sql = async (page: Page, q: string, p: unknown[] = []) => (await page.request.post('/dev/sql', { data: { q, p } })).json();
async function as(browser: Browser, who: 'employee' | 'manager' | 'owner'): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message)); (page as unknown as { errors: string[] }).errors = errors;
  await page.goto('/'); await page.getByLabel('Email').fill(`${who}.demo@r4ckd.net`); await page.getByLabel('Password').fill('demo password'); await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Time', level: 1 })).toBeVisible(); return page;
}
const tab = (p: Page, name: string) => p.getByRole('navigation').getByRole('button', { name }).click();
const shot = async (p: Page, name: string) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/staff-${name}.png`, fullPage: true }); } };

test('a wrong password is refused, and tokens are not in plain storage', async ({ page, browser }) => {
  await page.goto('/'); await shot(page, 'signin');
  await page.getByLabel('Email').fill('employee.demo@r4ckd.net'); await page.getByLabel('Password').fill('nope'); await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('do not match');
  const p = await as(browser, 'employee');
  expect(await p.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).toBe('{}');
});
test('employee clocks in, takes a break, works offline, and it syncs once', async ({ browser }) => {
  const p = await as(browser, 'employee');
  await p.getByLabel('Store').selectOption({ label: 'Main Street' }); await p.getByRole('button', { name: 'Clock in' }).click(); await expect(p.getByText('Clocked in at')).toBeVisible(); await shot(p, 'time');
  await p.context().setOffline(true);
  await p.getByRole('button', { name: 'Start break' }).click(); await expect(p.getByText('On break since')).toBeVisible(); await expect(p.getByText('is saved on this phone')).toBeVisible();
  await p.getByRole('button', { name: 'End break' }).click(); await expect(p.getByText('Clocked in at')).toBeVisible(); await expect(p.getByText('2 clock events')).toBeVisible();
  await p.context().setOffline(false); await expect(p.getByText(/clock events? (is|are) saved/)).toBeHidden({ timeout: 15_000 });
  const rows = await sql(p, "select action, offline, problem from time_clock_events where tenant_id = $1 order by created_at", [T]);
  expect(rows.map((r: { action: string; offline: boolean }) => [r.action, r.offline])).toEqual([['in', false], ['break_start', true], ['break_end', true]]);
  await p.getByRole('button', { name: 'Clock out' }).click(); await expect(p.getByText('You are clocked out')).toBeVisible();
  const e = await sql(p, "select source, flags from time_clock_cloud where tenant_id = $1 and employee_uid = $2 order by clock_in desc limit 1", [T, EMP]);
  expect(e[0].source).toBe('staff_app'); expect(e[0].flags).toContain('offline');
});
test('hours, edited marker and estimated pay with the disclaimer', async ({ browser }) => {
  const p = await as(browser, 'employee');
  await p.getByRole('tab', { name: 'Month' }).click(); await expect(p.getByText(/worked$/)).toBeVisible(); await expect(p.getByText('Edited by manager')).toBeVisible();
  await p.getByRole('tab', { name: 'Pay period' }).click(); await p.getByRole('button', { name: 'See estimated pay' }).click();
  await expect(p.getByText('Estimated gross pay')).toBeVisible(); await expect(p.getByText('not payroll')).toBeVisible(); await expect(p.getByText('Estimated deductions (estimate only)')).toBeVisible(); await shot(p, 'pay');
});
test('a trade goes from employee to coworker to manager', async ({ browser }) => {
  const e = await as(browser, 'employee'), m = await as(browser, 'manager');
  await tab(e, 'Schedule'); await shot(e, 'schedule'); await e.getByRole('tab', { name: 'Trades' }).click(); await expect(e.getByText('Ana Flores is offering')).toBeVisible();
  await sql(e, "update shifts set deleted = true where tenant_id = $1 and employee_uid = $2 and start_at > now()", [T, EMP]);          // free and well under 40 hours
  await e.getByRole('button', { name: 'Accept' }).click(); await expect(e.getByText('Waiting for a manager')).toBeVisible();
  await m.goto('/schedule/trades'); await expect(m.getByText('Sam Porter accepted')).toBeVisible(); await shot(m, 'trades'); await m.getByRole('button', { name: 'Approve' }).click(); await expect(m.getByText('Approved', { exact: true })).toBeVisible();
  await tab(e, 'More'); await e.getByRole('button', { name: /Inbox/ }).click(); await expect(e.getByText('Trade approved')).toBeVisible();
});
test('manager adds a shift and the person is told', async ({ browser }) => {
  const m = await as(browser, 'manager'); await tab(m, 'Schedule'); await m.getByRole('button', { name: 'Week after' }).click(); await m.getByRole('button', { name: 'Week after' }).click(); await m.getByRole('button', { name: 'Week after' }).click(); await m.getByRole('button', { name: 'Add shift' }).click();
  await m.getByLabel('Person').selectOption({ label: 'Sam Porter' }); await m.getByRole('button', { name: 'Save shift' }).click(); await m.getByRole('tab', { name: 'Team' }).click(); await expect(m.getByRole('button', { name: /9:00 AM to 5:00 PM Sam Porter/ })).toBeVisible();
  expect((await sql(m, "select title from staff_notifications where tenant_id = $1 and employee_uid = $2 and title = 'New shift'", [T, EMP])).length).toBe(1);
});
test('feed: read confirmation, reply, report, manager hides it', async ({ browser }) => {
  const e = await as(browser, 'employee'), m = await as(browser, 'manager');
  await tab(e, 'Team'); await e.getByRole('button', { name: /Announcements/ }).click(); await e.getByRole('button', { name: 'I have read this' }).click(); await expect(e.getByText('You confirmed this')).toBeVisible(); await expect(e.getByLabel('Write a post')).toHaveCount(0); await shot(e, 'feed');
  await tab(e, 'Team'); await e.getByRole('button', { name: /General/ }).click(); await e.getByRole('button', { name: '1 reply' }).click(); await e.getByLabel('Your reply').fill('Thanks, Marcus!'); await e.getByRole('dialog').getByRole('button', { name: 'Reply', exact: true }).click(); await expect(e.getByText('Thanks, Marcus!')).toBeVisible(); await e.getByRole('button', { name: 'Close' }).click();
  await e.getByRole('button', { name: 'Options for the post by Marcus Reed' }).click(); await e.getByRole('button', { name: 'Report this post' }).click(); await e.getByLabel('What is wrong with it?').fill('Test report'); await e.getByRole('button', { name: 'Send report' }).click(); await expect(e.getByText('A manager will review it')).toBeVisible();
  await m.goto('/feed/reports'); await expect(m.getByText('Test report')).toBeVisible(); await m.getByRole('button', { name: 'Hide' }).click(); await expect(m.getByText('Nothing to review.')).toBeVisible();
});
test('stock and sales are for managers; an employee cannot open them', async ({ browser }) => {
  const e = await as(browser, 'employee'); await expect(e.getByRole('navigation').getByRole('button', { name: 'Stock' })).toHaveCount(0);
  for (const u of ['/inventory', '/sales', '/hours']) { await e.goto(u); await expect(e.getByText('You do not have access to this.').first()).toBeVisible(); }
  const m = await as(browser, 'manager'); await tab(m, 'Stock'); await m.getByLabel('Store', { exact: true }).selectOption({ label: 'Main Street' }); await expect(m.getByText('96 units (4 boxes, 0 loose)')).toBeVisible(); await shot(m, 'stock');
  await m.getByLabel('Stock level').selectOption('low'); await expect(m.getByText('Trail Mix')).toHaveCount(0); await m.getByRole('button', { name: /Dark Chocolate/ }).click(); await expect(m.getByText('Out of stock')).toBeVisible(); await expect(m.getByText('Cost')).toHaveCount(0);
  await m.goto('/sales'); await m.getByRole('button', { name: 'Yesterday' }).click(); await expect(m.getByText('Matches the sales on file.')).toBeVisible(); await shot(m, 'sales');
});
test('manager changes a time entry with a reason; pay stays hidden', async ({ browser }) => {
  const m = await as(browser, 'manager'); await m.goto('/hours'); await expect(m.getByRole('button', { name: /Lee Tran/ })).toBeVisible(); await expect(m.getByText('Estimated gross')).toHaveCount(0); await shot(m, 'hours');
  const before = (await sql(m, 'select count(*)::int n from time_entry_edits where tenant_id = $1', [T]))[0].n;
  await m.getByRole('button', { name: 'Earlier' }).click(); await m.getByRole('button', { name: /Lee Tran/ }).click(); await m.getByRole('button', { name: 'Change' }).first().click();
  await m.getByRole('button', { name: 'Save' }).click(); expect(await m.getByLabel('Reason').evaluate((i: HTMLInputElement) => i.validity.valid)).toBe(false);
  await m.getByLabel('Reason').fill('Stayed late to stock'); await shot(m, 'edit'); await m.getByRole('button', { name: 'Save' }).click(); await expect(m.getByText('The entry shows it was edited.')).toBeVisible();
  expect((await sql(m, 'select count(*)::int n from time_entry_edits where tenant_id = $1', [T]))[0].n).toBe(before + 1);
});
test('a tax document opens inside the app after a check, for its owner only', async ({ browser }) => {
  const e = await as(browser, 'employee'), pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 40 100 Td (Sample W-2) Tj ET   \nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj trailer<</Root 1 0 R>>';
  await e.request.post('/dev/file', { data: { path: `tax-documents/${T}/${EMP}/a.pdf`, type: 'application/pdf', data: Buffer.from(pdf).toString('base64') } });
  const id = (await sql(e, "insert into tax_documents (tenant_id, employee_uid, year, type, storage_path) values ($1, $2, 2025, 'w2', $3) returning id", [T, EMP, `${T}/${EMP}/a.pdf`]))[0].id;
  await e.goto('/documents'); await e.getByRole('button', { name: /W-2 for 2025/ }).click();                                                  // a reload forgets the confirmation
  await e.getByLabel('Password').fill('demo password'); await e.getByRole('button', { name: 'Continue' }).click(); await expect(e.locator('.pdf canvas')).toBeVisible(); await expect(e.locator('.pdf canvas')).toHaveAttribute('aria-label', /Sample W-2/); await shot(e, 'document'); await expect(e.getByRole('button', { name: 'Share' })).toHaveCount(0);
  const m = await as(browser, 'manager'); await m.goto(`/documents/${id}`); await m.getByLabel('Password').fill('demo password'); await m.getByRole('button', { name: 'Continue' }).click(); await expect(m.getByText('You do not have access to this.')).toBeVisible();
  expect((await sql(e, 'select action, actor_name from tax_document_access where document_id = $1', [id]))).toEqual([{ action: 'open', actor_name: 'Sam Porter' }]);
});
test('invite, first sign-in, access off, account deletion', async ({ browser }) => {
  const m = await as(browser, 'manager'); await m.goto('/people'); await m.getByRole('button', { name: /Lee Tran/ }).click(); await m.getByLabel('Email for the invite').fill('lee@example.com'); await m.getByRole('button', { name: 'Invite to the app' }).click(); const code = await m.locator('.code').innerText();
  const n = await (await browser.newContext()).newPage(); await n.goto('/'); await n.getByRole('button', { name: 'I have an invite code' }).click(); await n.getByLabel('Invite code').fill(code); await n.getByLabel('Email').fill('lee@example.com'); await n.getByLabel('New password').fill('a fresh password'); await n.getByRole('button', { name: 'Set up my account' }).click();
  await expect(n.getByRole('heading', { name: 'Time', level: 1 })).toBeVisible(); await tab(n, 'More'); await shot(n, 'more'); await n.getByRole('button', { name: 'Settings' }).click(); await shot(n, 'settings'); await n.getByRole('button', { name: 'Delete account' }).click(); await expect(n.getByText('Your employer keeps them for 4 years')).toBeVisible(); await shot(n, 'delete');
  await n.getByLabel('Password').fill('a fresh password'); await n.getByLabel('I understand').check(); await n.getByRole('button', { name: 'Delete my account' }).click(); await expect(n.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(await sql(m, "select 1 from staff_accounts where email = 'lee@example.com'")).toEqual([]); expect((await sql(m, "select count(*)::int n from time_clock_cloud c join employees_cloud e on e.uid = c.employee_uid and e.tenant_id = c.tenant_id where e.name = 'Lee Tran'"))[0].n).toBeGreaterThan(3);
});
test('works as an installed page without a connection, light and dark, and without page errors', async ({ browser }) => {
  const p = await as(browser, 'employee'); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(1500); await p.reload(); await expect(p.getByText(/worked$/)).toBeVisible();
  await p.context().setOffline(true); await p.reload(); await expect(p.getByRole('heading', { name: 'Time', level: 1 })).toBeVisible(); await expect(p.getByText('Showing what was last saved')).toBeVisible(); await p.context().setOffline(false);
  await p.emulateMedia({ colorScheme: 'dark' }); await shot(p, 'dark'); expect((p as unknown as { errors: string[] }).errors).toEqual([]);
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
