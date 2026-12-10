import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
import fs from 'node:fs';
const T = fs.readFileSync('tpl.txt','utf8');
const b = await chromium.launch({ headless: true });
const { page: a } = await login(b, 'marketer@lotusretail.test');
const { page: k } = await login(b, 'manager@lotusretail.test');
const btns = async (p) => (await controls(p)).split('\n').filter(l=>/^button/.test(l) && !/Insert/.test(l)).map(l=>l.match(/(DISABLED )?"(.*)"/)?.[0]).join(', ');
const st = async () => { await a.goto(T, { waitUntil: 'networkidle' }); const t = await text(a); return t.split('Brand kits\n')[1]?.split('\n')[0] + ' | ' + t.slice(t.indexOf('Versions'), t.indexOf('Versions') + 250).replace(/\n/g,' / '); };
async function reqId() { const ib = await api(k, 'GET', '/inbox?limit=100'); return ib.body.items.find(i => (i.title||'').includes('WF-A SMS offer') && i.status === 'awaiting_approval')?.id; }
async function decide(id, action, note) {
  await k.goto('http://localhost:3200/inbox/' + id, { waitUntil: 'networkidle' });
  await k.getByRole('button', { name: action, exact: true }).click(); await k.waitForTimeout(500);
  const d = k.locator('[role=dialog]'); if (await d.count()) { if (note) await d.locator('textarea').fill(note); await d.getByRole('button', { name: action }).last().click(); }
  await k.waitForTimeout(1500);
}
let id; await a.goto(T, { waitUntil: 'networkidle' });
await a.getByRole('textbox', { name: 'Message' }).fill('WF-A Hi {{first_name|there}}, winter offer: use {{offer_code}} at {{store_link}}. Reply STOP to opt out');
await a.getByLabel('What changed (optional)').fill('added store link');
console.log('save disabled?', await a.getByRole('button', { name: 'Save', exact: true }).isDisabled()); await a.getByRole('button', { name: 'Save', exact: true }).click({ timeout: 5000 }); await a.waitForTimeout(1500);
console.log('after save:', await st());
await a.getByRole('button', { name: 'Submit for approval' }).click(); await a.waitForTimeout(1500);
await a.getByRole('button', { name: 'Withdraw' }).click(); await a.waitForTimeout(400);
const wd = a.locator('[role=dialog]'); if (await wd.count()) await wd.getByRole('button', { name: 'Withdraw' }).last().click();
await a.waitForTimeout(1500); console.log('after withdraw:', await st());
await a.getByRole('button', { name: 'Submit for approval' }).click(); await a.waitForTimeout(1500);
id = await reqId(); await decide(id, 'Reject', 'WF-A: wrong season');
console.log('after reject:', await st(), '\n buttons:', await btns(a)); await shot(a, '76-content-rejected');
console.log(' reject note visible?', (await text(a)).includes('wrong season'));
await a.getByRole('button', { name: 'Duplicate' }).click(); await a.waitForTimeout(600);
const dd = a.locator('[role=dialog]'); if (await dd.count()) { console.log('dup dialog', (await dd.innerText()).replace(/\n/g,' | ')); await dd.getByRole('button').last().click(); }
await a.waitForTimeout(2500); console.log('dup URL', a.url()); fs.writeFileSync('tpl2.txt', a.url());
console.log('dup page:', (await text(a)).slice(0, 200).replace(/\n/g,' | '), '\n buttons:', await btns(a));
await a.getByRole('button', { name: 'Submit for approval' }).click(); await a.waitForTimeout(1500);
const ib = await api(k, 'GET', '/inbox?limit=100'); const dup = ib.body.items.find(i => (i.title||'').includes('WF-A SMS offer') && i.status === 'awaiting_approval');
console.log('dup request', dup?.title); 
if (dup) { await decide(dup.id, 'Approve'); }
await a.reload({ waitUntil: 'networkidle' }); console.log('dup after approve:', (await text(a)).split('Brand kits\n')[1]?.split('\n')[0], '\n buttons:', await btns(a)); await shot(a, '77-content-approved');
await b.close(); console.log(JSON.stringify(logs));
