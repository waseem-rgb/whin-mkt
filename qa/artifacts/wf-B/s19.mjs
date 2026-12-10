import { chromium, login, shot, log, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'manager@lotusretail.test');
const p = await ctx.newPage();
await p.goto('http://localhost:3200/audience', { waitUntil: 'networkidle' });
await p.getByText('Possible duplicates').first().click(); await p.waitForTimeout(1500);
const t = await p.locator('main').innerText(); console.log('has Fatima pair:', t.includes('WF-B Fatima'), 'groups text:', t.match(/Possible duplicates\n(\d+)/)?.[1]);
const kb = p.getByRole('button', { name: 'Keep WF-B Fatima' }).first();
if (await kb.count()) {
  await kb.click(); await p.waitForTimeout(800);
  const d = p.locator('dialog[open], [role=dialog]').last(); console.log('MERGE DLG', (await d.innerText()).slice(0, 800));
  await shot(p, '19-merge-dialog', false);
  await d.getByRole('button').filter({ hasNotText: /cancel/i }).last().click(); await p.waitForTimeout(1500);
  console.log('after merge msgs', (await p.locator('[role=status],[role=alert]').allInnerTexts()).join('/'));
  await shot(p, '19-after-merge');
}
// segments tab
await p.goto('http://localhost:3200/audience?tab=segments', { waitUntil: 'networkidle' });
await p.getByRole('tab', { name: 'Segments' }).click().catch(() => p.getByRole('link', { name: 'Segments' }).first().click());
await p.waitForTimeout(1500);
await shot(p, '19-segments');
console.log('SEG', p.url(), (await p.locator('main').innerText()).slice(0, 1200));
console.log('B', (await p.locator('main button').allInnerTexts()).join(' | '));
await b.close(); console.log(log.join('\n'));
