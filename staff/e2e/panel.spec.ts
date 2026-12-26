// The Team tab of the Manager Portal and the Owner Console, with their own styles, against the same demo database.
import { readFileSync } from 'node:fs';
import { expect, test, type Browser } from './site';

const SHOTS = process.env.SHOTS, file = (f: string) => readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
async function panel(browser: Browser, who: string, app: 'manager-portal' | 'owner-console', site: string) {
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage(), errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(site + '/privacy.html');
  await page.setContent(`<html><head><base href="${site}/"><style>${file(app + '/renderer/app.css')}</style></head><body><div class="shell" style="display:block;height:100vh;overflow:auto"><div class="content" id="view"></div></div><div id="said" role="status"></div></body></html>`);
  await page.addScriptTag({ content: file(app + '/renderer/rackd-core.js') }); await page.addScriptTag({ content: file(app + '/renderer/team-panel.js') });
  await page.evaluate(async (mail) => {
    const post = async (u: string, b: object, t = 'x') => { const r = await fetch(u, { method: 'POST', headers: { authorization: `Bearer ${t}` }, body: JSON.stringify(b) }), d = await r.json(); if (!r.ok) throw new Error(d.error); return d; };
    const t = (await post('/functions/v1/staff-app', { action: 'sign_in', email: mail, password: 'demo password', device_id: 'panel' })).access_token;
    (window as any).RackdTeamPanel.mount(document.getElementById('view'), { rpc: (n: string, a: object) => post(`/rest/v1/rpc/${n}`, a, t), staffApp: (action: string, a: object) => post('/functions/v1/staff-app', { ...a, action }, t), toast: (m: string) => { document.getElementById('said')!.textContent = m; } });
  }, `${who}.demo@r4ckd.net`);
  await expect(page.getByRole('tab', { name: 'People' })).toBeVisible();
  const tab = async (n: string) => { await page.getByRole('tab', { name: n, exact: true }).click(); await expect(page.locator('#tpBody .spin')).toHaveCount(0); if (SHOTS) await page.screenshot({ path: `${SHOTS}/panel-${who}-${n.replace(' ', '')}.png` }); };
  return { page, errors, tab };
}
test('owner: pay, invite, documents, permissions, settings', async ({ browser, site }) => {
  const { page, errors, tab } = await panel(browser, 'owner', 'owner-console', site), row = page.getByRole('row', { name: /Ana Flores/ });
  await tab('People'); await row.getByRole('button', { name: 'Pay' }).click(); await page.getByLabel('Hourly rate').fill('17.25'); await page.getByRole('button', { name: 'Add a deduction' }).click(); await page.getByLabel('Deduction name').fill('Uniform'); await page.getByLabel('Amount').fill('5'); if (SHOTS) await page.screenshot({ path: `${SHOTS}/panel-owner-pay.png` });
  await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(row).toContainText('$17.25');
  await row.getByRole('button', { name: 'App access' }).click(); await page.getByLabel('Email').fill('ana@example.com'); await page.getByRole('button', { name: 'Make invite code' }).click(); await expect(page.getByText('I have an invite code')).toBeVisible(); await page.getByRole('button', { name: 'Close' }).click(); await expect(row).toContainText('Invited');
  await row.getByRole('button', { name: 'Tax documents' }).click(); await page.getByLabel('PDF from').setInputFiles({ name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') }); await page.getByRole('button', { name: 'Upload' }).click(); await expect(page.getByRole('alert')).toContainText('Choose a PDF');
  await page.getByLabel('PDF from').setInputFiles({ name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample') }); await page.getByRole('button', { name: 'Upload' }).click(); await expect(page.locator('#said')).toHaveText('Document added');
  await page.getByRole('button', { name: 'Who opened tax documents' }).click(); await expect(page.getByRole('cell', { name: /Uploaded .* of Ana Flores/ })).toBeVisible(); await page.getByRole('button', { name: 'Close' }).click();
  await tab('Permissions'); await page.getByLabel('Manager: See pay rates').check(); await expect(page.locator('#said')).toHaveText('Saved'); await page.getByLabel('Different for one person').selectOption({ label: 'Marcus Reed (Manager)' }); await page.getByLabel('Marcus Reed: See pay rates').selectOption('No'); await expect(page.locator('#said')).toHaveText('Saved'); await expect(page.getByLabel('Marcus Reed: See pay rates')).toHaveValue('false');
  await tab('Settings'); await page.locator('[name=pay_period_type]').selectOption('weekly'); await page.getByLabel('Main Street: latitude').fill('41.88'); await page.getByRole('button', { name: 'Save settings' }).click(); await expect(page.locator('#said')).toContainText('both the latitude'); await page.getByLabel('Longitude').nth(1).fill('-87.63'); await page.getByRole('button', { name: 'Save settings' }).click(); await expect(page.locator('#said')).toHaveText('Settings saved');
  await tab('Hours'); await expect(page.getByRole('columnheader', { name: 'Estimated gross' })).toBeVisible(); await tab('Team feed'); await page.getByRole('button', { name: 'Add a channel' }).click(); await page.getByLabel('Name').fill('Deliveries'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByRole('cell', { name: 'Deliveries' })).toBeVisible(); expect(errors).toEqual([]);
});
test('manager: hours with a reason, schedule and templates, sales; no pay, no owner tabs', async ({ browser, site }) => {
  const { page, errors, tab } = await panel(browser, 'manager', 'manager-portal', site);
  await tab('People'); await expect(page.getByRole('columnheader', { name: 'Hourly rate' })).toHaveCount(0); for (const n of ['Permissions', 'Settings']) await expect(page.getByRole('tab', { name: n })).toHaveCount(0);
  await tab('Hours'); await page.getByRole('button', { name: 'Earlier' }).click(); const row = page.getByRole('row', { name: /Lee Tran.*Change/ }).first(); await row.getByRole('button', { name: 'Change' }).click(); await page.getByLabel('Reason').fill('Left early'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByRole('row', { name: /Marcus Reed Lee Tran .* Left early/ })).toBeVisible(); await expect(page.getByRole('row', { name: /Marcus Reed.*Change$/ })).toHaveCount(0);
  await tab('Schedule'); await page.getByRole('button', { name: 'Save week as template' }).click(); await page.getByLabel('Name').fill('Normal week'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByLabel('Template')).toContainText('Normal week');
  for (let i = 0; i < 4; i++) { await page.getByRole('button', { name: 'Later' }).click(); await expect(page.locator('#tpBody .spin')).toHaveCount(0); } await page.getByRole('button', { name: 'Fill this week' }).click(); await expect(page.locator('#said')).toContainText('shifts added'); await expect(page.getByRole('button', { name: /9:00 AM to 5:00 PM/ }).first()).toBeVisible();
  await tab('Sales audit'); await page.getByRole('button', { name: 'Yesterday' }).click(); await expect(page.getByText('Matches the sales on file.')).toBeVisible(); if (SHOTS) await page.screenshot({ path: `${SHOTS}/panel-manager-sales2.png` }); expect(errors).toEqual([]);
});
