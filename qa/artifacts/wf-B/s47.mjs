import { chromium, login, shot, log, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const LOTUS = 'a1e00000-0000-4000-8000-000000000002';
const pages = ['/audience', '/audience/8259dbb7-4567-4b82-8a6f-3e2c40513221', '/social', '/leads/9cf1a3d3-1067-4598-a646-0a7d66f64fb3', '/agents', '/settings/privacy-requests', '/surveys', '/loyalty', '/settings/ai', '/journeys'];
for (const who of ['marketer@lotusretail.test', 'viewer@lotusretail.test', 'agency@example.test']) {
  const ctx = await login(b, who);
  const s = (await api(ctx, 'GET', '/v1/session')).body; console.log('\n=====', who, 'company:', s.company?.displayName, 'role:', JSON.stringify(s.membership?.role || s.role || s.company?.role || '').slice(0, 60), 'companies:', JSON.stringify(s.companies || s.memberships || '').slice(0, 200));
  const p = await ctx.newPage();
  for (const path of pages) {
    await p.goto('http://localhost:3200' + path, { waitUntil: 'networkidle' });
    const bt = [...new Set((await p.locator('main button').allInnerTexts()).map((x) => x.trim()).filter((x) => x && x.length < 30))].slice(0, 14);
    const head = (await p.locator('main').innerText().catch(() => '')).slice(0, 110).replace(/\n/g, ' / ');
    console.log(path, '=>', head, '|| BTN:', bt.join(', '));
    if (path === '/agents' || path === '/settings/ai') await shot(p, `47-${who.split('@')[0]}${path.replace(/\//g, '-')}`, false);
  }
  if (who.startsWith('viewer')) { const r = await api(ctx, 'POST', '/v1/contacts', { firstName: 'WF-B', lastName: 'ViewerTry', email: 'wfb-v@example.test' }); console.log('viewer create contact', r.status, r.body.error?.message); }
  if (who.startsWith('marketer')) { const r = await api(ctx, 'GET', '/v1/autopilot'); console.log('marketer autopilot', r.status); }
  if (who.startsWith('agency')) { const r = await api(ctx, 'GET', '/v1/contacts?q=WF-B', null, LOTUS); console.log('agency WF-B contacts in Lotus', r.status, (r.body.items || []).map((c) => c.displayName)); }
  await ctx.close();
}
await b.close(); console.log(log.join('\n'));
