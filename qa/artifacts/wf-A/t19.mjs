import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const NID='c45cb6c3-9663-45e9-a8b2-7eb9a2945c92', P='http://localhost:3200/plan/'+NID;
const k = await login(b, 'manager@lotusretail.test'); const pg = k.page;
const o = await login(b, 'owner@lotusretail.test'); const op = o.page;
async function startChange(reason) {
  await pg.goto(P, { waitUntil: 'networkidle' });
  await pg.getByRole('button', { name: 'Request change' }).click(); const d = pg.locator('[role=dialog]');
  await d.locator('textarea, input[type=text]').first().fill(reason); await d.getByRole('button', { name: 'Start change request' }).click(); await pg.waitForTimeout(1200);
}
await startChange('WF-A: discard me');
await pg.getByRole('button', { name: 'Discard change' }).click(); await pg.waitForTimeout(500);
const dd = pg.locator('[role=dialog]'); if (await dd.count()) { console.log('discard dialog', await dd.innerText()); await dd.getByRole('button').last().click(); }
await pg.waitForTimeout(1200);
console.log('after discard:', (await text(pg)).slice(0, 250).replace(/\n/g,' | '));
await startChange('WF-A: raise lead goal to 450');
await pg.getByRole('button', { name: 'Edit change' }).first().click(); await pg.waitForTimeout(400);
await pg.getByLabel('Target').first().fill('450');
await pg.getByRole('button', { name: 'Save' }).click(); await pg.waitForTimeout(1000);
await pg.getByRole('button', { name: /Submit change/ }).click(); await pg.waitForTimeout(1500);
await op.goto(P, { waitUntil: 'networkidle' });
await op.goto('http://localhost:3200' + await op.getByRole('link', { name: /Open the request/ }).getAttribute('href'), { waitUntil: 'networkidle' });
console.log('owner change request why:', (await text(op)).split('Why it needs approval')[1]?.slice(0, 300));
await shot(op, '33-owner-change-request');
await op.getByRole('button', { name: 'Approve' }).click(); await op.waitForTimeout(500);
const d2 = op.locator('[role=dialog]'); if (await d2.count()) await d2.getByRole('button', { name: 'Approve' }).last().click();
await op.waitForTimeout(1500);
await pg.goto(P, { waitUntil: 'networkidle' });
console.log('== after change approved', (await text(pg)).slice(0, 500).replace(/\n/g,' | '));
await pg.locator('main button', { hasText: /^History$/ }).first().click(); await pg.waitForTimeout(600);
await shot(pg, '34-history-superseded');
console.log('== history', (await text(pg)).split('Hierarchy').slice(-1)[0].slice(0, 1500));
const l = await api(pg, 'GET', '/plans?limit=50'); console.log('plans list', l.body.items?.filter(p=>p.name.startsWith('Q3 2026')||p.name.startsWith('WF-A')).map(p=>p.name+':'+p.status+':v'+p.version));
await pg.goto('http://localhost:3200/plan', { waitUntil: 'networkidle' }); await shot(pg, '35-plan-list');
console.log('== plan list', (await text(pg)).slice(0, 1200));
await b.close(); console.log(JSON.stringify(logs));
