import { chromium, login, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const r = await api(ctx, 'POST', '/v1/events/e0f55891-1cd3-46d1-b777-ed77a55caf1e/publish', {}); console.log(r.status, JSON.stringify(r.body));
await b.close();
