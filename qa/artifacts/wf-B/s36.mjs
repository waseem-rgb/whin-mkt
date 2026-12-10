import { chromium, login, shot, log, api, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const LID = '9cf1a3d3-1067-4598-a646-0a7d66f64fb3';
const l = await api(ctx, 'GET', '/v1/leads/' + LID); console.log('LEAD', JSON.stringify(l.body).slice(0, 1500));
const lines = await api(ctx, 'POST', '/v1/leads/lines', { ids: [LID], language: 'en' }); console.log('lines', lines.status, JSON.stringify(lines.body).slice(0, 300));
const bd = await api(ctx, 'GET', '/v1/leads/board'); console.log('board cols', JSON.stringify(bd.body).slice(0, 200), (bd.body.columns || []).map((c) => c.key || c.id || c.name));
const subs = await api(ctx, 'GET', '/v1/forms/c0f80000-0000-4000-8000-200000000001/submissions'); console.log('subs', JSON.stringify((subs.body.items || subs.body).slice?.(0, 2)).slice(0, 800));
await b.close();
