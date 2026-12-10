import { chromium, login, shot, log, api, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const asha = '8259dbb7-4567-4b82-8a6f-3e2c40513221';
const p = await ctx.newPage();
await p.goto(`http://localhost:3200/audience/${asha}`, { waitUntil: 'networkidle' });
await p.getByRole('tab', { name: 'Consent' }).click().catch(() => p.getByRole('button', { name: 'Consent' }).click());
await p.getByRole('button', { name: 'Record consent' }).first().click(); await p.waitForTimeout(600);
const dlg = p.locator('dialog[open], [role=dialog]').last();
await dlg.locator('textarea, input').first().fill('WF-B asked at store counter');
await dlg.getByRole('button', { name: 'Record consent' }).click(); await p.waitForTimeout(1500);
await shot(p, '09-consent-given');
// copy preference link via Actions
await p.getByRole('button', { name: 'Actions' }).click(); await p.getByText('Copy preference link').click(); await p.waitForTimeout(1500);
const dlg2 = p.locator('dialog[open], [role=dialog]').last();
console.log('PREF DLG', (await dlg2.innerText().catch(() => '')).slice(0, 600));
await shot(p, '09-pref-link', false);
const pl = await api(ctx, 'POST', `/v1/contacts/${asha}/preference-link/copy`, {});
console.log('pref link api', pl.status, JSON.stringify(pl.body).slice(0, 300));
const url = pl.body.url || pl.body.link;
if (url) {
  const cust = await b.newContext({ viewport: { width: 390, height: 844 } }); const cp = await cust.newPage();
  await cp.goto(url.replace(/^https?:\/\/[^/]+/, 'http://localhost:3200'), { waitUntil: 'networkidle' });
  await shot(cp, '09-pref-centre-390');
  console.log('PREF PAGE', (await cp.locator('body').innerText()).slice(0, 1500));
  console.log('BTNS', (await cp.locator('button, input[type=checkbox]').evaluateAll((e) => e.map((x) => x.innerText || x.name + ':' + x.checked))).join(' | '));
  await cust.close();
}
await b.close(); console.log(log.join('\n'));
