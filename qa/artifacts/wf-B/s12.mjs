import { chromium, login, shot, log, api, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const all = await api(ctx, 'GET', '/v1/contacts?q=WF-B&limit=50');
const items = all.body.items || all.body.contacts || [];
const ids = Object.fromEntries(items.map((c) => [c.email, c.id])); console.log(ids);
const fs = await import('node:fs'); fs.writeFileSync('ids.json', JSON.stringify(ids));
for (const [email, btn] of [['wfb-3@example.test', 'Request my data'], ['wfb-4@example.test', 'Delete my data']]) {
  const pl = await api(ctx, 'POST', `/v1/contacts/${ids[email]}/preference-link/copy`, {});
  const cust = await b.newContext({ viewport: { width: 390, height: 844 } }); const cp = await cust.newPage();
  cp.on('response', (r) => { if (r.status() >= 400) log.push(`[cust ${r.status()}] ${r.url()}`); });
  await cp.goto(pl.body.preferencesUrl, { waitUntil: 'networkidle' });
  const t0 = Date.now();
  await cp.getByRole('button', { name: btn }).click(); await cp.waitForTimeout(1200);
  await shot(cp, `12-${btn.replace(/ /g, '-')}-click-390`);
  const dlg = cp.locator('dialog[open], [role=dialog]').last();
  console.log(btn, 'DLG:', (await dlg.innerText().catch(() => '')).slice(0, 500));
  const confirmBtn = dlg.getByRole('button').filter({ hasText: /send|confirm|request|delete|ask/i }).first();
  if (await confirmBtn.count()) { await confirmBtn.click(); await cp.waitForTimeout(1500); }
  await shot(cp, `12-${btn.replace(/ /g, '-')}-after-390`);
  console.log(btn, 'AFTER:', (await cp.locator('body').innerText()).slice(0, 900));
  // mail
  await sleep(2500);
  const m = await fetch(`http://localhost:8026/api/v1/search?query=${encodeURIComponent('to:' + email)}&limit=3`).then((r) => r.json());
  for (const mm of m.messages || []) console.log('  MAIL', mm.Created, mm.Subject);
  await cust.close();
}
await b.close(); console.log(log.join('\n'));
