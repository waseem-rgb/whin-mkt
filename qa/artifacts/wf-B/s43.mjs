import { chromium, login, shot, log, api, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const E = 'e0f55891-1cd3-46d1-b777-ed77a55caf1e';
const p = await ctx.newPage();
await p.goto('http://localhost:3200/events/' + E, { waitUntil: 'networkidle' });
await p.getByRole('tab', { name: 'Details' }).click().catch(() => p.getByRole('button', { name: 'Details' }).click());
await p.getByLabel('Address').fill('12 MG Road, Pune 411001'); await p.getByRole('button', { name: 'Save changes' }).click(); await p.waitForTimeout(1500);
await p.getByRole('button', { name: 'Publish' }).click(); await p.locator('dialog[open], [role=dialog]').last().getByRole('button', { name: 'Publish' }).click(); await p.waitForTimeout(2000);
console.log('pub msg', (await p.locator('[role=status],[role=alert]').allInnerTexts()).join('/'));
const mail = async (e, sub) => { for (let i = 0; i < 12; i++) { const m = await fetch(`http://localhost:8026/api/v1/search?query=${encodeURIComponent('to:' + e + (sub ? ' subject:' + sub : ''))}`).then((r) => r.json()); if (m.messages?.length) return m.messages; await sleep(800); } return []; };
async function register(first, email, tag) {
  const cust = await b.newContext({ viewport: { width: 390, height: 844 } }); const cp = await cust.newPage();
  cp.on('response', async (r) => { if (r.status() >= 400) log.push(`[cust ${tag} ${r.status()}] ${r.url()} ${(await r.text().catch(() => '')).slice(0, 150)}`); });
  await cp.goto('http://localhost:3200/e/ev_5A6i5d9qLmSvwIvk21Q-', { waitUntil: 'networkidle' });
  if (tag === 'r1') { await shot(cp, '43-event-page-390'); console.log('labels', (await cp.locator('label').allInnerTexts()).join(' | ').slice(0, 300)); }
  await sleep(4000);
  const ins = cp.locator('form input[type=text], form input[type=email], form input[type=tel]');
  const n = await ins.count(); const vals = [first, 'WF-B', email, '+9198765110' + (10 + Number(tag.slice(1)))];
  for (let i = 0; i < n; i++) { const t = await ins.nth(i).getAttribute('type'); const nm = await ins.nth(i).getAttribute('name'); if (t === 'email') await ins.nth(i).pressSequentially(email); else if (t === 'tel') await ins.nth(i).pressSequentially(vals[3]); else if (/website/.test(nm || '')) {} else if (/last/i.test(nm || '')) await ins.nth(i).pressSequentially('WF-B'); else await ins.nth(i).pressSequentially(first); }
  await cp.locator('form button[type=submit]').click(); await cp.waitForTimeout(2500);
  await shot(cp, `43-registered-${tag}-390`);
  console.log(tag, 'AFTER', (await cp.locator('main, body').first().innerText()).slice(-300).replace(/\n/g, ' | '));
  const ms = await mail(email, 'Confirm'); console.log(tag, 'mails', ms.map((m) => m.Subject));
  if (ms[0]) { const full = await fetch(`http://localhost:8026/api/v1/message/${ms[0].ID}`).then((r) => r.json()); const link = (full.Text.match(/https?:\/\/\S+confirm\S*/) || full.Text.match(/https?:\/\/\S+/))[0];
    await cp.goto(link, { waitUntil: 'networkidle' }); const bt = cp.getByRole('button').filter({ hasText: /confirm/i }).first(); if (await bt.count()) { await bt.click(); await cp.waitForTimeout(2000); }
    await shot(cp, `43-confirmed-${tag}-390`); console.log(tag, 'CONFIRMED', (await cp.locator('body').innerText()).slice(0, 500).replace(/\n/g, ' | ')); }
  await sleep(2000); const all = await mail(email); console.log(tag, 'all mails', all.map((m) => m.Subject));
  await cust.close();
}
await register('Hari', 'wfb-9@example.test', 'r1');
await register('Indu', 'wfb-10@example.test', 'r2');
const regs = await api(ctx, 'GET', `/v1/events/${E}/registrations`); console.log('REGS', JSON.stringify(regs.body).slice(0, 900));
await b.close(); console.log(log.join('\n'));
