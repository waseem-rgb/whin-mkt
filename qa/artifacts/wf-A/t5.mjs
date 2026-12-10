import { chromium, login, shot, text, controls, logs } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const { page } = await login(b, 'manager@lotusretail.test');
await page.goto('http://localhost:3200/plan/new', { waitUntil: 'networkidle' });
await page.getByLabel('Plan name').fill('WF-A Q4 plan manual');
await page.getByRole('button', { name: 'Quarter' }).click();
await page.getByLabel(/Total budget/).fill('600000');
await page.getByRole('button', { name: 'Next' }).click();
await page.getByLabel('Target').fill('500');
await page.getByRole('button', { name: 'Next' }).click();
for (const [slot, ch, amt] of [['WF-A Email push', 'email', '300000'], ['WF-A WhatsApp', 'whatsapp', '200000']]) {
  await page.getByRole('button', { name: 'Add line' }).click();
  await page.getByLabel('Campaign slot').last().fill(slot);
  await page.getByLabel('Channel').last().selectOption(ch);
  await page.getByLabel(/Amount/).last().fill(amt);
}
await page.waitForTimeout(300);
console.log('Next disabled?', await page.getByRole('button', { name: 'Next' }).isDisabled());
await shot(page, '06-plan-lines-mismatch');
console.log((await text(page)).split('Budget\n').slice(-1)[0].slice(0, 600));
await page.getByRole('button', { name: 'Put the remainder on the last line' }).click();
await page.waitForTimeout(300);
console.log('after remainder amounts:', await page.getByLabel(/Amount/).evaluateAll(e => e.map(x => x.value)));
await page.getByRole('button', { name: 'Next' }).click();
await page.waitForTimeout(500);
await shot(page, '07-plan-review');
console.log('--- REVIEW'); console.log(await text(page)); console.log(await controls(page));
await b.close(); console.log(logs);
