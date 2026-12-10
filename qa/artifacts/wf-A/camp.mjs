import { shot, text, controls } from './lib.mjs';
export async function makeCampaign(pg, { name, budget, line = /Diwali Festive Sale/, submit = true, verbose = false, tag }) {
  await pg.goto('http://localhost:3200/campaigns/new', { waitUntil: 'networkidle' });
  await pg.getByLabel('Campaign name').fill(name);
  await pg.getByLabel('Brand').selectOption({ label: 'Lotus Home' });
  const plan = pg.getByLabel('Marketing plan');
  const v = await plan.locator('option', { hasText: 'Q3 2026: 400 leads' }).getAttribute('value');
  await plan.selectOption(v); await pg.waitForTimeout(800);
  if (verbose) console.log(await controls(pg));
  const bl = pg.getByLabel(/Budget line/);
  if (await bl.count()) { const opts = await bl.locator('option').allInnerTexts(); if (verbose) console.log('lines:', opts); const i = opts.findIndex(o => line.test(o)); if (i >= 0) await bl.selectOption({ index: i }); }
  await pg.getByRole('button', { name: 'Next' }).click(); await pg.waitForTimeout(800);
  if (verbose) { console.log('-- audience'); console.log(await controls(pg)); }
  const boxes = pg.locator('main input[type=checkbox]');
  await boxes.first().check(); await pg.waitForTimeout(1500);
  if (verbose) { await shot(pg, `${tag}-audience`); console.log((await text(pg)).slice(-700)); }
  await pg.getByRole('button', { name: 'Next' }).click(); await pg.waitForTimeout(800);
  if (verbose) { console.log('-- message'); console.log(await controls(pg)); }
  await pg.getByLabel('Email', { exact: true }).check().catch(async () => pg.getByText('Email', { exact: true }).first().click());
  const brief = pg.getByLabel(/brief/i); if (await brief.count()) await brief.fill('WF-A test brief');
  await pg.getByRole('button', { name: 'Next' }).click(); await pg.waitForTimeout(800);
  if (verbose) { console.log('-- schedule'); console.log(await controls(pg)); }
  const dates = pg.locator('main input[type=text]');
  await pg.getByLabel(/Starts|Start/).first().fill('2027-01-05').catch(()=>{});
  await pg.getByLabel(/Ends|End/).first().fill('2027-01-20').catch(()=>{});
  await pg.getByLabel(/Budget/).first().fill(String(budget));
  await pg.waitForTimeout(600);
  if (verbose) { await shot(pg, `${tag}-schedule`); console.log((await text(pg)).slice(-900)); }
  const sb = pg.getByRole('button', { name: submit ? 'Submit' : 'Save as draft' }); if (!(await sb.count())) { await shot(pg, 'zz-camp-stuck'); console.log('STUCK', (await text(pg)).slice(-800), await controls(pg)); return pg.url(); } await sb.click();
  await pg.waitForTimeout(2500); await pg.waitForLoadState('networkidle');
  return pg.url();
}
