import { chromium, login, shot, log, api, sleep } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const J = '18d0f540-b3aa-4de9-9e8e-c889d2f6c671';
const en = (await api(ctx, 'GET', `/v1/journeys/${J}/enrolments`)).body.items;
const by = Object.fromEntries(en.map((e) => [e.contact.name, e]));
for (const n of ['WF-B Asha', 'WF-B Chitra']) { const d = await api(ctx, 'GET', `/v1/journeys/${J}/enrolments/${by[n].id}`); console.log(n, JSON.stringify(d.body.steps || d.body).slice(0, 700)); }
for (const e of ['wfb-1', 'wfb-3', 'wfb-6', 'wfb-7']) { const m = await fetch(`http://localhost:8026/api/v1/search?query=to:${e}@example.test`).then((r) => r.json()); console.log(e, (m.messages || []).map((x) => x.Subject).join(' || ')); }
// Chitra buys -> goal
const ev = await api(ctx, 'POST', `/v1/contacts/${by['WF-B Chitra'].contact.id}/events`, { type: 'purchase', occurredAt: new Date().toISOString(), amount: '1500', summary: 'WF-B test purchase', channel: 'store' });
console.log('purchase event', ev.status, JSON.stringify(ev.body).slice(0, 200));
// skip wait for Fatima & Asha via UI
const p = await ctx.newPage();
for (const n of ['WF-B Fatima', 'WF-B Asha']) {
  await p.goto(`http://localhost:3200/journeys/${J}`, { waitUntil: 'networkidle' });
  const r = await api(ctx, 'POST', `/v1/journeys/${J}/enrolments/${by[n].id}/skip-wait`, {}); console.log('skip', n, r.status, JSON.stringify(r.body).slice(0, 150));
}
await sleep(10000);
const en2 = (await api(ctx, 'GET', `/v1/journeys/${J}/enrolments`)).body.items;
for (const e of en2) { const d = await api(ctx, 'GET', `/v1/journeys/${J}/enrolments/${e.id}`); console.log(e.contact.name, e.status, e.exitReason, JSON.stringify((d.body.steps || []).map((s) => [s.nodeId || s.node, s.status, s.outcome])).slice(0, 500)); }
await p.goto(`http://localhost:3200/journeys/${J}`, { waitUntil: 'networkidle' });
await p.getByRole('tab', { name: /Contacts/ }).click().catch(() => {}); await p.waitForTimeout(1000);
await shot(p, '29-journey-after');
await b.close(); console.log(log.join('\n'));
