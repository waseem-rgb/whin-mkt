import { chromium, shot, log, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
async function submit(tag, name, email, consent) {
  const cust = await b.newContext({ viewport: { width: 390, height: 844 } }); const cp = await cust.newPage();
  cp.on('response', async (r) => { if (r.url().includes('/submit')) log.push(`[${tag} ${r.status()}] ${(await r.text()).slice(0, 200)}`); });
  await cp.goto('http://localhost:3200/f/fm_lotushome_diwali_0001', { waitUntil: 'networkidle' });
  await sleep(5000);
  await cp.getByLabel('Your name').pressSequentially(name); await cp.getByRole('textbox', { name: 'Email' }).pressSequentially(email);
  await cp.getByLabel('Mobile number').pressSequentially('+919876511008');
  await cp.getByLabel('Gift budget').selectOption({ index: 2 });
  await cp.getByLabel('Anything else?').fill('WF-B: Diwali gift for my mother');
  if (consent) await cp.locator('input[type=checkbox]').first().check();
  await sleep(500);
  await cp.getByRole('button', { name: 'Send my enquiry' }).click(); await cp.waitForTimeout(3000);
  await shot(cp, `34-form-${tag}-390`);
  console.log(tag, (await cp.locator('body').innerText()).slice(-500).replace(/\n/g, ' | '));
  await cust.close();
}
await submit('new', 'WF-B Gita', 'wfb-8@example.test', true);
await submit('dup', 'WF-B Gita R', 'wfb-8@example.test', false);
await sleep(3000);
const m = await fetch(`http://localhost:8026/api/v1/search?query=to:wfb-8@example.test`).then((r) => r.json()); console.log('MAIL', (m.messages || []).map((x) => x.Subject));
await b.close(); console.log(log.join('\n'));
