import { chromium, login, shot, log, api, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const J = '18d0f540-b3aa-4de9-9e8e-c889d2f6c671', chitra = '5db87b03-43b8-48c8-8236-be526607fded';
const ev = await api(ctx, 'POST', `/v1/contacts/${chitra}/events`, { type: 'purchase', amount: { amount: '1500', currency: 'INR' }, summary: { order: 'WFB-ORD-1' }, channel: 'store' });
console.log('purchase', ev.status, JSON.stringify(ev.body));
await sleep(10000);
const en = (await api(ctx, 'GET', `/v1/journeys/${J}/enrolments`)).body.items; console.log(en.map((e) => [e.contact.name, e.status, e.exitReason]));
const p = await ctx.newPage();
await p.goto(`http://localhost:3200/journeys/${J}`, { waitUntil: 'networkidle' });
for (const action of ['Pause', 'Resume', 'Stop for good']) {
  await p.getByRole('button', { name: action }).click(); await p.waitForTimeout(800);
  const d = p.locator('dialog[open], [role=dialog]').last(); const dt = await d.innerText().catch(() => '');
  console.log(action, 'DLG:', dt.slice(0, 400));
  if (dt) { const inp = d.locator('input[type=text], textarea'); if (await inp.count()) await inp.first().fill('STOP'); await d.getByRole('button').filter({ hasNotText: /cancel|keep/i }).last().click().catch((e) => console.log(e.message.slice(0, 80))); }
  await p.waitForTimeout(1800);
  const t = await p.locator('main').innerText(); console.log(' ->', t.slice(0, 200).replace(/\n/g, ' | '));
  await shot(p, `30-journey-${action.replace(/ /g, '-')}`, false);
}
await b.close(); console.log(log.join('\n'));
