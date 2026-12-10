import { chromium, login, shot, log, api, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
for (const email of ['wfb-3@example.test', 'wfb-4@example.test']) {
  const m = await fetch(`http://localhost:8026/api/v1/search?query=${encodeURIComponent('to:' + email + ' subject:Confirm')}&limit=1`).then((r) => r.json());
  const full = await fetch(`http://localhost:8026/api/v1/message/${m.messages[0].ID}`).then((r) => r.json());
  const links = [...full.Text.matchAll(/https?:\/\/\S+/g)].map((x) => x[0]); console.log(email, links);
  const link = links.find((l) => /confirm/.test(l)) || links[0];
  const cust = await b.newContext({ viewport: { width: 390, height: 844 } }); const cp = await cust.newPage();
  cp.on('response', (r) => { if (r.status() >= 400) log.push(`[cust ${r.status()}] ${r.url()}`); });
  await cp.goto(link, { waitUntil: 'networkidle' });
  const bt = cp.getByRole('button').filter({ hasText: /confirm/i }).first();
  if (await bt.count()) { await bt.click(); await cp.waitForTimeout(1500); }
  await shot(cp, `13-confirm-${email.split('@')[0]}-390`);
  console.log('CONFIRM PAGE', (await cp.locator('body').innerText()).slice(0, 500));
  await cust.close();
}
const ctx = await login(b, 'manager@lotusretail.test');
const p = await ctx.newPage();
await p.goto('http://localhost:3200/settings/privacy-requests', { waitUntil: 'networkidle' });
await shot(p, '13-privacy-requests-list');
console.log('LIST', (await p.locator('main').innerText()).slice(0, 2000));
await b.close(); console.log(log.join('\n'));
