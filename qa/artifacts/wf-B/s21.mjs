import { chromium, login, shot, log, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const p = await ctx.newPage();
await p.goto('http://localhost:3200/audience/segments/new', { waitUntil: 'networkidle' });
await p.getByLabel('Who should be in this segment?').fill('People whose name starts with WF-B who live in Pune or Mumbai and agreed to email');
await p.getByRole('button', { name: 'Draft with AI' }).click(); await p.waitForTimeout(6000);
await shot(p, '21-seg-ai-draft');
const t = await p.locator('main').innerText(); console.log('AI', t.slice(t.indexOf('Describe your audience'), t.indexOf('Describe your audience') + 400), '\n...COUNT', t.slice(t.indexOf('Contacts in this segment'), t.indexOf('Contacts in this segment') + 400));
const selVals = await p.locator('main select').evaluateAll((s) => s.map((x) => x.selectedOptions[0]?.text)); console.log('conditions', selVals, await p.locator('main input[type=text]').evaluateAll((s)=>s.map(x=>x.value)));
// manual: new page
await p.goto('http://localhost:3200/audience/segments/new', { waitUntil: 'networkidle' });
await p.getByLabel('Name', { exact: true }).first().fill('WF-B email-ok Pune Mumbai');
const s = p.locator('main select'); 
// first condition select: field
const sels = await s.evaluateAll((x) => x.map((e) => e.getAttribute('aria-label') || e.name || ''));
console.log('select labels', sels);
await s.nth(1).selectOption({ label: 'Name' }); await s.nth(2).selectOption({ label: 'starts with' });
await p.getByLabel('Value').fill('WF-B');
await p.getByLabel('Email', { exact: true }).check();
await p.waitForTimeout(2500);
await shot(p, '21-seg-manual');
const t2 = await p.locator('main').innerText(); console.log('COUNT', t2.slice(t2.indexOf('Contacts in this segment'), t2.indexOf('Contacts in this segment') + 600));
await p.getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(2000);
console.log('after save', p.url(), (await p.locator('[role=status],[role=alert]').allInnerTexts()).join('/'));
await shot(p, '21-seg-saved');
await b.close(); console.log(log.join('\n'));
