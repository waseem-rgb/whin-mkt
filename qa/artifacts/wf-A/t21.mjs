import { chromium, login, logs } from './lib.mjs';
const b = await chromium.launch({ headless: true });
for (const e of ['viewer@lotusretail.test','marketer@lotusretail.test','agency@example.test','owner@lotusretail.test']) {
  try { const { page } = await login(b, e); console.log(e, 'OK', page.url()); } catch (x) { console.log(e, 'FAIL', x.message); }
}
await b.close();
