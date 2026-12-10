import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
import fs from 'node:fs';
const S = fs.readFileSync('send.txt', 'utf8');
const b = await chromium.launch({ headless: true });
const { page: a } = await login(b, 'marketer@lotusretail.test');
const { page: k } = await login(b, 'manager@lotusretail.test');
const { page: o } = await login(b, 'owner@lotusretail.test');
const status = async () => { await a.goto(S, { waitUntil: 'networkidle' }); return (await text(a)).split('\n').slice(3, 5).join(' '); };
async function schedule(tag) {
  await a.goto(S, { waitUntil: 'networkidle' });
  await a.getByRole('textbox', { name: /^Date/ }).fill('2026-12-12'); await a.locator('main input[type=time]').fill('10:00');
  await a.getByRole('button', { name: 'Schedule' }).click(); await a.waitForTimeout(600);
  const d = a.locator('[role=dialog]'); if (await d.count()) { console.log('  schedule dialog:', (await d.innerText()).replace(/\n/g,' | ')); await d.getByRole('button').last().click(); }
  await a.waitForTimeout(2000);
  console.log('  toast:', (await a.locator('[role=status]').allInnerTexts()).join('/'));
  if (tag) await shot(a, tag);
  const t = await text(a); console.log('  after schedule:', t.slice(0, 700).replace(/\n/g,' | '));
  const ib = await api(k, 'GET', '/inbox?limit=100'); const it = ib.body.items.find(i => (i.title||'').includes('WF-A email over limit') && i.status === 'awaiting_approval'); return it ? '/inbox/' + it.id : null;
}
async function decide(pg, href, action, note) {
  await pg.goto('http://localhost:3200' + href, { waitUntil: 'networkidle' });
  const btn = pg.getByRole('button', { name: action, exact: true });
  if (!(await btn.count())) { console.log(`  no ${action}:`, (await text(pg)).slice(0, 300).replace(/\n/g,' | ')); return; }
  await btn.click(); await pg.waitForTimeout(500);
  const d = pg.locator('[role=dialog]'); if (await d.count()) { if (note) await d.locator('textarea').fill(note); await d.getByRole('button', { name: action }).last().click(); }
  await pg.waitForTimeout(1500);
}
let h;
console.log('3) cancel while waiting'); h = await (async()=>{ const ib = await api(k, 'GET', '/inbox?limit=100'); const it = ib.body.items.find(i => (i.title||'').includes('WF-A email over limit') && i.status === 'awaiting_approval'); return '/inbox/'+it.id; })();
await a.goto(S, { waitUntil: 'networkidle' }); console.log('  buttons:', (await controls(a)).split('\n').filter(l=>/button/.test(l)).map(l=>l.match(/"(.*)"/)?.[1]).join(', '));
const cb = a.getByRole('button', { name: /Cancel/ }).first(); await cb.click(); await a.waitForTimeout(500);
const d = a.locator('[role=dialog]'); if (await d.count()) { console.log('  cancel dialog:', (await d.innerText()).replace(/\n/g,' | ')); await d.getByRole('button', { name: 'Yes, cancel' }).click(); }
await a.waitForTimeout(1500); console.log('  after cancel:', await status());
const rq = await api(k, 'GET', h.replace('/inbox', '/inbox')); console.log('  request status after cancel:', rq.body.status);
console.log('4) approve by owner'); h = await schedule(); await decide(o, h, 'Approve');
console.log('  after approve:', await status()); await shot(a, '69-send-after-approve');
await b.close(); console.log(JSON.stringify(logs));
