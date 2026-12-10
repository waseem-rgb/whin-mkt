import { chromium, login, shot, log, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const p = await ctx.newPage();
const btns = async () => (await p.locator('main button').allInnerTexts()).filter(Boolean).join(' | ');
const body = async () => (await p.locator('main').innerText()).replace(/^[\s\S]*?Website tracking\n/, '').slice(0, 1600);
const list = await api(ctx, 'GET', '/v1/privacy/requests');
const reqs = (list.body.items || list.body); const r7 = reqs.find((r) => r.number === 7 || r.ref === 7) || reqs.find((r)=>JSON.stringify(r).includes('Chitra')); const r8 = reqs.find((r)=>JSON.stringify(r).includes('WF-B Dev'));
console.log(JSON.stringify(r7).slice(0, 400));
for (const [r, tag] of [[r7, 'r7'], [r8, 'r8']]) {
  await p.goto(`http://localhost:3200/settings/privacy-requests/${r.id}`, { waitUntil: 'networkidle' });
  await shot(p, `15-${tag}-detail`);
  console.log(tag, 'DETAIL', await body()); console.log('B', await btns());
}
await b.close(); console.log(log.join('\n'));
