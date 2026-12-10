import { chromium, login, shot, log, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const asha = '8259dbb7-4567-4b82-8a6f-3e2c40513221', brand = 'f9147210-8c43-42ce-b774-58fa50f9ffe4';
for (const [n, e] of [['Fatima', 'wfb-6@example.test'], ['Fatima', 'wfb-7@example.test']]) { const r = await api(ctx, 'POST', '/v1/contacts', { firstName: 'WF-B', lastName: n, email: e, city: 'Pune', brandIds: [brand] }); console.log('create', r.status); }
const p = await ctx.newPage();
await p.goto(`http://localhost:3200/audience/${asha}`, { waitUntil: 'networkidle' });
await p.getByRole('tab', { name: 'Consent' }).click().catch(() => p.getByRole('button', { name: 'Consent' }).click());
await p.getByRole('button', { name: 'Record consent' }).first().click(); await p.waitForTimeout(1000);
const dlg = p.locator('dialog[open], [role=dialog]').last();
console.log('DLG', (await dlg.innerText()).slice(0, 1200));
await shot(p, '08-record-consent', false);
// try fill: select status given + source
const selects = dlg.locator('select'); console.log('selects', await selects.evaluateAll((s) => s.map((x) => [x.name || x.id, [...x.options].map((o) => o.value).join(',')])));
await b.close(); console.log(log.join('\n'));
