import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const NID='c45cb6c3-9663-45e9-a8b2-7eb9a2945c92', P='http://localhost:3200/plan/'+NID;
for (const e of ['marketer@lotusretail.test','viewer@lotusretail.test','agency@example.test']) {
  const { page } = await login(b, e);
  await page.goto('http://localhost:3200/plan', { waitUntil: 'networkidle' });
  const tag = e.split('@')[0];
  await shot(page, `40-plan-list-${tag}`);
  console.log(`== ${tag} /plan:`, (await text(page)).slice(0, 400).replace(/\n/g,' | '));
  console.log(await controls(page).then(c=>c.split('\n').filter(l=>/button|a "/.test(l)).slice(0,8).join('\n')));
  await page.goto(P, { waitUntil: 'networkidle' });
  await shot(page, `41-plan-detail-${tag}`);
  console.log(`== ${tag} plan detail:`, (await text(page)).slice(0, 300).replace(/\n/g,' | '));
  console.log(await controls(page).then(c=>c.split('\n').filter(l=>/button/.test(l)).join(', ')));
  await page.goto('http://localhost:3200/plan/new', { waitUntil: 'networkidle' });
  console.log(`== ${tag} /plan/new:`, (await text(page)).slice(0, 200).replace(/\n/g,' | '));
}
await b.close(); console.log(JSON.stringify(logs));
