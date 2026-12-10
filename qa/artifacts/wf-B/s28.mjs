import { chromium, login, shot, log, api, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const J = '18d0f540-b3aa-4de9-9e8e-c889d2f6c671';
const p = await ctx.newPage();
await p.goto('http://localhost:3200/journeys/' + J, { waitUntil: 'networkidle' });
for (const name of ['WF-B Asha', 'WF-B Chitra', 'WF-B Fatima']) {
  await p.getByRole('button', { name: 'Add a contact' }).click(); await p.waitForTimeout(800);
  const d = p.locator('dialog[open], [role=dialog]').last();
  if (name === 'WF-B Asha') { console.log('ADD DLG', (await d.innerText()).slice(0, 400)); await shot(p, '28-add-contact-dlg', false); }
  const inp = d.locator('input[type=search], input[type=text], input:not([type])').first();
  if (await inp.count()) { await inp.fill(name); await p.waitForTimeout(1200); const opt = d.getByText(name, { exact: false }).first(); await opt.click().catch(() => {}); }
  else await d.locator('select').first().selectOption({ label: name }).catch((e) => console.log('sel', e.message.slice(0, 80)));
  await p.waitForTimeout(500);
  await d.getByRole('button').filter({ hasNotText: /cancel|close/i }).last().click().catch((e) => console.log('click', e.message.slice(0, 80)));
  await p.waitForTimeout(1500);
  console.log(name, 'msg:', (await p.locator('[role=status],[role=alert]').allInnerTexts()).join('/').slice(0, 200));
}
await sleep(8000);
await p.reload({ waitUntil: 'networkidle' });
await p.getByRole('tab', { name: /Contacts/ }).click().catch(() => {}); await p.waitForTimeout(1200);
await shot(p, '28-journey-contacts');
const t = await p.locator('main').innerText(); console.log('CONTACTS', t.slice(t.indexOf('Everyone'), t.indexOf('Everyone') + 1000));
const en = await api(ctx, 'GET', `/v1/journeys/${J}/enrolments`); console.log(JSON.stringify(en.body).slice(0, 1500));
await b.close(); console.log(log.join('\n'));
