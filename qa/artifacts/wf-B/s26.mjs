import { chromium, login, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const J = '18d0f540-b3aa-4de9-9e8e-c889d2f6c671';
const j = (await api(ctx, 'GET', '/v1/journeys/' + J)).body;
console.log(Object.keys(j), JSON.stringify(j.definition || j.draft).slice(0, 300));
await b.close();
