import { chromium, login, shot, log, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const p = await ctx.newPage();
async function add(first, last, email, phone, tag) {
  await p.goto('http://localhost:3200/audience', { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: 'Add contact' }).first().click();
  await p.getByLabel('First name').fill(first); await p.getByLabel('Last name').fill(last);
  await p.getByLabel('Email', { exact: true }).fill(email); if (phone) await p.getByLabel('Phone', { exact: true }).fill(phone);
  await p.getByLabel('City').fill('Pune');
  await p.getByLabel('Lotus Home').check().catch(() => {});
  await p.waitForTimeout(1200); // duplicate check
  await shot(p, `04-add-${first}`, false);
  await p.getByRole('button', { name: 'Save' }).click();
  await p.waitForTimeout(2000);
  console.log('after save', first, p.url());
  const alerts = await p.locator('[role=alert], [role=status], .toast').allInnerTexts(); console.log('  msgs:', alerts.join(' / ').slice(0, 300));
}
await add('WF-B', 'Asha', 'wfb-1@example.test', '+91 98765 11001');
await shot(p, '04-after-save-asha', false);
await add('WF-B', 'Asha Dup', 'WFB-1@Example.test', '');
await shot(p, '04-dup-asha', false);
await add('WF-B', 'Bala', 'wfb-2@example.test', '9876511002');
const list = await api(ctx, 'GET', '/v1/contacts?q=WF-B');
console.log(JSON.stringify(list.body).slice(0, 800));
await b.close(); console.log(log.join('\n'));
