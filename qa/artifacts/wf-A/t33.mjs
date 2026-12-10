import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const { page: a } = await login(b, 'marketer@lotusretail.test');
await a.goto('http://localhost:3200/content/templates', { waitUntil: 'networkidle' });
await shot(a, '70-content-list');
console.log((await text(a)).slice(0, 600)); console.log((await controls(a)).split('\n').filter(l=>!/-> \/content\/templates\/[0-9a-f]{8}/.test(l)).join('\n'));
await b.close(); console.log(JSON.stringify(logs));
