import { chromium, login, shot, log, api, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const E = 'e0f55891-1cd3-46d1-b777-ed77a55caf1e';
const ctx = await login(b, 'manager@lotusretail.test');
const m = (await fetch(`http://localhost:8026/api/v1/search?query=${encodeURIComponent('to:wfb-10@example.test subject:"place opened"')}`).then((r) => r.json())).messages[0];
const txt = (await fetch(`http://localhost:8026/api/v1/message/${m.ID}`).then((r) => r.json())).Text; const code = txt.match(/\b[a-zA-Z0-9]{6} [a-zA-Z0-9]{6} [a-zA-Z0-9]{6} [a-zA-Z0-9]{4}\b/)?.[0]; console.log('code in email?', code, '| has QR attachment line?', /QR|code/i.test(txt));
const p = await ctx.newPage();
await p.goto('http://localhost:3200/checkin/' + E, { waitUntil: 'networkidle' });
if (code) { await p.getByLabel('Ticket code').fill(code); await p.getByRole('button', { name: 'Check in', exact: true }).click(); await p.waitForTimeout(2000); await shot(p, '46-checkin-result'); console.log('CHECKIN RESULT', (await p.locator('body').innerText()).slice(0, 400).replace(/\n/g, ' | ')); }
await p.goto('http://localhost:3200/events/' + E, { waitUntil: 'networkidle' });
await p.getByRole('button', { name: 'Cancel event' }).click(); const d = p.locator('dialog[open], [role=dialog]').last();
await d.locator('input').first().fill('WF-B Rangoli workshop'); await d.getByRole('button', { name: 'Cancel event' }).click(); await p.waitForTimeout(3000);
console.log('after cancel', (await p.locator('main').innerText()).slice(0, 150).replace(/\n/g, ' | '));
await sleep(4000);
console.log('Indu mails', (await fetch(`http://localhost:8026/api/v1/search?query=to:wfb-10@example.test`).then((r) => r.json())).messages.map((x) => x.Subject));
await b.close(); console.log(log.join('\n'));
