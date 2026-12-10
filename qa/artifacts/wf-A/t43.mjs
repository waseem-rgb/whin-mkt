import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const { page: a } = await login(b, 'marketer@lotusretail.test');
const W = 'http://localhost:3200/campaigns/broadcasts/95badf4b-37c2-4d24-8a2f-31a51f6cf6d0';
await a.goto(W, { waitUntil: 'networkidle' });
await a.getByRole('textbox', { name: /^Date/ }).fill('2026-12-12'); await a.locator('main input[type=time]').fill('23:30');
await a.getByRole('button', { name: /^Schedule/ }).click({ timeout: 5000 }).catch(e => console.log('schedule click:', e.message.split('\n')[0]));
await a.waitForTimeout(1500);
console.log('msgs with 0 reachable:', (await a.locator('[role=status],[role=alert]').allInnerTexts()).join(' / ').slice(0, 300));
await a.getByRole('combobox', { name: /Audience/ }).selectOption({ label: 'Hindi speakers with WhatsApp consent · segment' });
await a.getByLabel('Offer code').fill('WFA10');
await a.getByRole('button', { name: 'Save changes' }).click(); await a.waitForTimeout(2000);
const t = await text(a); console.log('who gets it:', t.slice(t.indexOf('Who gets it'), t.indexOf('Who gets it') + 400).replace(/\n/g,' | '));
await a.getByRole('textbox', { name: /^Date/ }).fill('2026-12-12'); await a.locator('main input[type=time]').fill('23:30');
await a.getByRole('button', { name: /^Schedule/ }).click({ timeout: 5000 }).catch(e => console.log('schedule click:', e.message.split('\n')[0]));
await a.waitForTimeout(800); const d = a.locator('[role=dialog]'); if (await d.count()) { console.log('dialog:', (await d.innerText()).replace(/\n/g,' | ')); await d.getByRole('button').last().click(); }
await a.waitForTimeout(2000);
await shot(a, '84-wa-after-schedule');
console.log('after schedule:', (await text(a)).slice(0, 400).replace(/\n/g,' | '), '\n msgs:', (await a.locator('[role=status],[role=alert]').allInnerTexts()).join(' / ').slice(0, 400));
const c = a.getByRole('button', { name: /^Cancel/ }).first();
if (await c.count()) { await c.click(); await a.waitForTimeout(500); const d2 = a.locator('[role=dialog]'); if (await d2.count()) { console.log('cancel dialog:', (await d2.innerText()).replace(/\n/g,' | ')); await d2.getByRole('button', { name: /Yes/ }).click(); } await a.waitForTimeout(1500); console.log('after cancel:', (await text(a)).slice(0, 150).replace(/\n/g,' | ')); }
console.log(JSON.stringify(logs));
await b.close();
