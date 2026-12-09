// Throwaway: screenshots of /sign-in at 390px and 1440px on localhost only; records console errors.
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { chromium } = require('playwright-core');
const browser = await chromium.launch({ headless: true });
for (const width of [390, 1440]) {
  const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 300)}`));
  page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
  await page.goto('http://localhost:3200/sign-in', { waitUntil: 'networkidle' });
  await page.screenshot({ path: `qa/artifacts/fe-sign-in-${width}.png`, fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  console.log(width, 'horizontal overflow px:', overflow, 'title:', await page.title());
  console.log(errors.join('\n') || '(no console errors)');
  await page.close();
}
await browser.close();
