import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const { page: a } = await login(b, 'marketer@lotusretail.test');
await a.goto('http://localhost:3200/content/templates/new', { waitUntil: 'networkidle' });
await shot(a, '70-content-new');
console.log((await text(a)).slice(0, 800)); console.log(await controls(a));
await b.close(); console.log(JSON.stringify(logs));
