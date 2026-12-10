import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const { page: a } = await login(b, 'marketer@lotusretail.test');
await a.goto('http://localhost:3200/campaigns/broadcasts/new', { waitUntil: 'networkidle' });
await a.getByLabel('Name').fill('WF-A WhatsApp over limit');
await a.getByLabel('WhatsApp number').selectOption({ index: 1 });
await a.getByLabel('Template').selectOption({ index: 1 });
await a.getByLabel('Audience').selectOption({ label: 'Diwali SMS guests · list' });
await a.getByRole('button', { name: 'Create draft' }).click(); await a.waitForTimeout(2500); await a.waitForLoadState('networkidle');
const W = a.url(); console.log('URL', W);
await shot(a, '82-wa-draft');
const t = await text(a); console.log(t.slice(0, 2200).replace(/\n/g,' | '));
console.log((await controls(a)).split('\n').filter(l=>/button|input\[(text|time)/.test(l)).join(', '));
const date = a.getByRole('textbox', { name: /^Date/ });
if (await date.count()) { await date.fill('2026-12-12'); await a.locator('main input[type=time]').fill('23:30').catch(()=>{}); }
const sch = a.getByRole('button', { name: /^Schedule/ });
if (await sch.count()) { await sch.click(); await a.waitForTimeout(600); const d = a.locator('[role=dialog]'); if (await d.count()) { console.log('dialog:', (await d.innerText()).replace(/\n/g,' | ')); await d.getByRole('button').last().click(); } await a.waitForTimeout(2000); }
await shot(a, '83-wa-after-schedule');
console.log('after schedule:', (await text(a)).slice(0, 1200).replace(/\n/g,' | '));
console.log(JSON.stringify(logs));
await b.close();
