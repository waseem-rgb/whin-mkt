import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
import { makeCampaign } from './camp.mjs';
import fs from 'node:fs';
const b = await chromium.launch({ headless: true });
const { page: pg } = await login(b, 'marketer@lotusretail.test');
const u1 = await makeCampaign(pg, { name: 'WF-A over my limit', budget: 15000 });
await shot(pg, '53-campaign-awaiting');
console.log('C1', u1, (await text(pg)).slice(0, 900).replace(/\n/g,' | ')); console.log(await controls(pg));
const u2 = await makeCampaign(pg, { name: 'WF-A over the line', budget: 200000, line: /Christmas Cheer/ });
console.log('C2', u2, (await text(pg)).slice(0, 300).replace(/\n/g,' | '));
fs.writeFileSync('camps.json', JSON.stringify({ u1, u2 }));
const k = await login(b, 'manager@lotusretail.test');
const inbox = await api(k.page, 'GET', '/inbox?limit=100');
for (const n of ['WF-A over my limit', 'WF-A over the line']) {
  const it = inbox.body.items.find(i => (i.title||'').includes(n));
  console.log(n, '-> in Kavya inbox?', !!it, it?.id);
  if (!it) continue;
  await k.page.goto('http://localhost:3200/inbox/' + it.id, { waitUntil: 'networkidle' });
  await shot(k.page, n.includes('line') ? '55-kavya-over-line-request' : '54-kavya-over-limit-request');
  console.log((await text(k.page)).slice(0, 1800)); console.log(await controls(k.page));
}
await b.close(); console.log(JSON.stringify(logs));
