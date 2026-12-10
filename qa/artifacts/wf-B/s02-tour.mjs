import { chromium, login, shot, log } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const p = await ctx.newPage();
for (const path of process.argv.slice(2)) {
  await p.goto('http://localhost:3200' + path, { waitUntil: 'networkidle' });
  const name = 'tour' + path.replace(/[\/?=&]/g, '_');
  await shot(p, name, false);
  const btns = await p.locator('main button, main a[role=button], main a.btn, main [role=tab]').evaluateAll((els) => els.map((e) => (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ')).filter(Boolean));
  const h = await p.locator('main h1, main h2').allInnerTexts();
  console.log('###', path, p.url(), '\nH:', h.join(' | ').slice(0, 300), '\nB:', [...new Set(btns)].join(' | ').slice(0, 700));
}
await b.close(); console.log(log.join('\n'));
