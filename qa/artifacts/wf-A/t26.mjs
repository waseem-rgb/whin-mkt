import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
import fs from 'node:fs';
const { u1, u2 } = JSON.parse(fs.readFileSync('camps.json'));
const b = await chromium.launch({ headless: true });
const { page: a } = await login(b, 'marketer@lotusretail.test');
const { page: k } = await login(b, 'manager@lotusretail.test');
const { page: o } = await login(b, 'owner@lotusretail.test');
async function reqOf(pg, url) { await pg.goto(url, { waitUntil: 'networkidle' }); const l = pg.getByRole('link', { name: 'Open in the Inbox' }); return (await l.count()) ? await l.getAttribute('href') : null; }
async function decide(pg, href, action, note) {
  await pg.goto('http://localhost:3200' + href, { waitUntil: 'networkidle' });
  const btn = pg.getByRole('button', { name: action, exact: true });
  if (!(await btn.count())) { console.log(`  no ${action} button; page says:`, (await text(pg)).slice(0, 300).replace(/\n/g,' | ')); return false; }
  console.log(`  ${action} disabled?`, await btn.isDisabled());
  await btn.click(); await pg.waitForTimeout(500);
  const d = pg.locator('[role=dialog]'); if (await d.count()) { if (note) await d.locator('textarea').fill(note); await d.getByRole('button', { name: action }).last().click(); }
  await pg.waitForTimeout(1500);
  console.log('  result:', (await pg.locator('[role=alert],[role=status]').allInnerTexts()).join(' / ').slice(0, 300), '| status:', (await text(pg)).match(/Request\n([^\n]+)/)?.[1]);
  return true;
}
const h2 = await reqOf(a, u2); console.log('C2 request', h2);
console.log('Kavya tries to approve C2 (2,00,000, above her limit):');
await decide(k, h2, 'Approve'); await shot(k, '56-kavya-over-her-limit');
console.log('Arjun opens own request:'); await a.goto('http://localhost:3200' + h2, { waitUntil: 'networkidle' }); console.log(await controls(a));
console.log('Priya sends back C2:'); await decide(o, h2, 'Send back', 'WF-A: lower it to 90,000');
await a.goto(u2, { waitUntil: 'networkidle' }); await shot(a, '57-campaign-sentback');
console.log('C2 after send back:', (await text(a)).slice(0, 600).replace(/\n/g,' | ')); console.log(await controls(a));
// edit while awaiting (C1)
await a.goto(u1 + '/edit', { waitUntil: 'networkidle' }); await shot(a, '58-edit-while-awaiting');
console.log('C1 edit while awaiting:', (await text(a)).slice(0, 500).replace(/\n/g,' | '));
const h1 = await reqOf(a, u1);
console.log('Kavya approves C1:'); await decide(k, h1, 'Approve');
await a.goto(u1, { waitUntil: 'networkidle' }); console.log('C1 after approve:', (await text(a)).slice(0, 200).replace(/\n/g,' | ')); console.log((await controls(a)).split('\n').filter(l=>/button|Edit/.test(l)).join(', '));
await b.close(); console.log(JSON.stringify(logs));
