import { chromium, login, shot, text, controls, logs } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const { page } = await login(b, 'manager@lotusretail.test');
await page.goto('http://localhost:3200/plan/new', { waitUntil: 'networkidle' });
await shot(page, '01-plan-new');
console.log(await text(page)); console.log('---'); console.log(await controls(page));
console.log(logs);
await b.close();
