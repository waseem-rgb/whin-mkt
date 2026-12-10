import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const NID='c45cb6c3-9663-45e9-a8b2-7eb9a2945c92', P='http://localhost:3200/plan/'+NID;
const k = await login(b, 'manager@lotusretail.test'); const pg = k.page;
const o = await login(b, 'owner@lotusretail.test'); const op = o.page;
const tab = (p, n) => p.locator('main button', { hasText: new RegExp('^'+n+'$') }).first().click();
async function decide(action, note) {
  await op.goto(P, { waitUntil: 'networkidle' });
  const t = await text(op); console.log('owner sees plan:', t.slice(0, 400).replace(/\n/g,' | '));
  const link = op.getByRole('link', { name: /Open the request/ });
  if (!(await link.count())) { console.log('NO open-the-request link for owner'); console.log(await controls(op)); return; }
  await op.goto('http://localhost:3200' + await link.getAttribute('href'), { waitUntil: 'networkidle' });
  console.log('owner request:', (await text(op)).split('What changes')[1]?.slice(0, 500));
  await op.getByRole('button', { name: action }).click(); await op.waitForTimeout(500);
  const d = op.locator('[role=dialog]'); if (await d.count()) { if (note) await d.locator('textarea').fill(note); await d.getByRole('button', { name: action }).last().click(); }
  await op.waitForTimeout(1500);
}
// try submit unchanged
await pg.goto(P, { waitUntil: 'networkidle' });
await pg.getByRole('button', { name: 'Submit change for approval' }).click(); await pg.waitForTimeout(1500);
console.log('submit unchanged ->', (await pg.locator('[role=alert],[role=status]').allInnerTexts()).join(' / '), '|', (await text(pg)).slice(0, 300).replace(/\n/g,' | '));
await shot(pg, '30-change-submitted-unchanged');
await decide('Send back', 'WF-A: please move 50,000 from ads to email');
await pg.goto(P, { waitUntil: 'networkidle' });
await shot(pg, '31-change-sentback');
console.log('== kavya after change send back', (await text(pg)).slice(0, 600)); console.log(await controls(pg));
await tab(pg, 'Budget'); await pg.waitForTimeout(400);
await pg.getByRole('button', { name: /Edit change|Edit/ }).first().click(); await pg.waitForTimeout(500);
const amts = pg.getByLabel(/Amount/); console.log('amounts', await amts.evaluateAll(e=>e.map(x=>x.value)));
await amts.nth(0).fill('200000'); await amts.nth(2).fill('150000');
await pg.getByRole('button', { name: 'Save' }).click(); await pg.waitForTimeout(1200);
await pg.getByRole('button', { name: /Submit change/ }).click(); await pg.waitForTimeout(1500);
await decide('Reject', 'WF-A: no');
await pg.goto(P, { waitUntil: 'networkidle' });
await shot(pg, '32-change-rejected');
console.log('== kavya after change reject', (await text(pg)).slice(0, 600)); console.log(await controls(pg));
await b.close(); console.log(JSON.stringify(logs));
