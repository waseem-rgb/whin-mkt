import { chromium, login, shot, log, api, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const LID = '9cf1a3d3-1067-4598-a646-0a7d66f64fb3';
const p = await ctx.newPage();
await p.goto('http://localhost:3200/leads/' + LID, { waitUntil: 'networkidle' });
const head = async () => (await p.locator('main').innerText()).slice(0, 160).replace(/\n/g, ' | ');
const btns = async () => (await p.locator('main button').allInnerTexts()).filter(Boolean).slice(0, 6).join(' | ');
let i = 0;
for (const name of ['Log contact', 'Mark MQL', 'Hand to sales', /Accept|Qualif|Working/, /Won|Mark won|Close as won/]) {
  const bt = p.getByRole('button', { name }).first();
  if (!(await bt.count())) { console.log('no button', String(name), 'available:', await btns()); continue; }
  await bt.click(); await p.waitForTimeout(900);
  const d = p.locator('dialog[open], [role=dialog]').last(); const dt = await d.innerText().catch(() => '');
  if (dt) { console.log('DLG', String(name), dt.slice(0, 500).replace(/\n/g, ' | ')); await shot(p, `37-dlg-${i}`, false);
    const sel = d.locator('select'); if (await sel.count()) await sel.first().selectOption({ index: 1 }).catch(() => {});
    const inp = d.locator('input[type=text], input:not([type]), textarea, input[inputmode]'); for (let k = 0; k < await inp.count(); k++) await inp.nth(k).fill(k === 0 ? '25000' : 'WF-B note').catch(() => {});
    await d.getByRole('button').filter({ hasNotText: /cancel|close/i }).last().click().catch((e) => console.log('dlg click', e.message.slice(0, 100))); }
  await p.waitForTimeout(1500); i++;
  console.log('after', String(name), '=>', await head(), '| buttons:', await btns(), '| msg:', (await p.locator('[role=status],[role=alert]').allInnerTexts()).join('/').slice(0, 150));
}
await shot(p, '37-lead-final');
await b.close(); console.log(log.join('\n'));
