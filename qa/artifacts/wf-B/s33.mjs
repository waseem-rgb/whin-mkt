import { chromium, shot, log, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
async function submit(tag, vals, fast = false) {
  const cust = await b.newContext({ viewport: { width: 390, height: 844 } }); const cp = await cust.newPage();
  cp.on('response', (r) => { if (r.status() >= 400) log.push(`[cust ${tag} ${r.status()}] ${r.request().method()} ${r.url()}`); });
  await cp.goto('http://localhost:3200/f/fm_lotushome_diwali_0001', { waitUntil: 'networkidle' });
  if (tag === 'a') { await shot(cp, '33-form-390'); console.log('LABELS', (await cp.locator('label').allInnerTexts()).join(' | ')); console.log('INPUTS', await cp.locator('input, select, textarea').evaluateAll((e) => e.map((x) => `${x.type}:${x.name}:${x.offsetParent ? 'vis' : 'hid'}`))); }
  if (!fast) await sleep(4000);
  for (const [name, v] of Object.entries(vals)) {
    const el = cp.locator(`[name="${name}"]`).first();
    const tagName = await el.evaluate((x) => x.tagName + ':' + x.type).catch(() => 'none');
    if (tagName.startsWith('SELECT')) await el.selectOption({ index: 1 }); else if (tagName.includes('checkbox')) await el.check({ force: true }); else await el.fill(v, { force: true }).catch((e) => console.log('fill', name, e.message.slice(0, 60)));
  }
  await cp.locator('button[type=submit]').first().click(); await cp.waitForTimeout(2500);
  await shot(cp, `33-form-after-${tag}-390`);
  console.log(tag, 'AFTER:', (await cp.locator('body').innerText()).slice(0, 400).replace(/\n/g, ' | '));
  await cust.close();
}
await submit('a', { name: 'WF-B Gita', email: 'wfb-8@example.test', mobile: '9876511008', budget: '', occasion: '', message: 'WF-B: need a Diwali gift for my mother' });
await submit('dup', { name: 'WF-B Gita', email: 'wfb-8@example.test', mobile: '9876511008', budget: '', occasion: '', message: 'WF-B: second enquiry same person' });
await submit('empty', {});
await submit('bademail', { name: 'WF-B X', email: 'not-an-email', mobile: '12' });
await b.close(); console.log(log.join('\n'));
