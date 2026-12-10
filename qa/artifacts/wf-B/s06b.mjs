import { chromium, login, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const r = await api(ctx, 'POST', '/v1/contacts', { firstName: 'WF-B', lastName: 'Asha K', email: 'wfb-1b@example.test', phone: '+919876511001', brandIds: ['f91'] });
console.log(r.status, JSON.stringify(r.body).slice(0, 300));
await b.close();
