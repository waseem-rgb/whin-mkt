import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const { page: a } = await login(b, 'marketer@lotusretail.test');
for (const p of ['/campaigns/broadcasts/new', '/campaigns/push']) {
  await a.goto('http://localhost:3200' + p, { waitUntil: 'networkidle' });
  console.log('== ', p, (await text(a)).slice(0, 400).replace(/\n/g,' | ')); console.log(await controls(a));
}
await b.close(); console.log(JSON.stringify(logs));
