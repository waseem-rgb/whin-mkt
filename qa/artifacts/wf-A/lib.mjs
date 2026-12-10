import { createRequire } from 'node:module';
const require = createRequire('/Users/waseem/Projects/whinora-marketing/whin-mkt/apps/api/package.json');
export const { chromium } = require('playwright-core');
export const DIR = '/Users/waseem/Projects/whinora-marketing/whin-mkt/qa/artifacts/wf-A/';
export const WEB = 'http://localhost:3200';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function latestCode(email, since) {
  for (let i = 0; i < 30; i++) {
    const r = await fetch('http://localhost:8026/api/v1/messages?limit=50').then(r => r.json());
    const m = (r.messages || []).find(m => m.To?.some(t => t.Address.toLowerCase() === email) && /sign-in code/.test(m.Subject) && new Date(m.Created).getTime() >= since - 2000);
    if (m) return m.Subject.match(/(\d{6})/)[1];
    await sleep(500);
  }
  throw new Error('no code for ' + email);
}
export const logs = {};
import fs from 'node:fs';
export async function login(browser, email, width = 1440) {
  const sf = DIR + 'state-' + email + '.json';
  if (fs.existsSync(sf)) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, storageState: sf });
    const page = await ctx.newPage(); hook(page, email);
    await page.goto(WEB + '/inbox', { waitUntil: 'networkidle' });
    if (!page.url().includes('sign-in')) return { ctx, page };
    await ctx.close();
  }
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await ctx.newPage();
  hook(page, email);
  await doLogin(page, email); await ctx.storageState({ path: sf }); return { ctx, page };
}
function hook(page, email) {
  const L = logs[email] = logs[email] || [];
  page.on('console', m => { if (m.type() === 'error') L.push(`console: ${m.text().slice(0, 200)} @ ${page.url()}`); });
  page.on('pageerror', e => L.push(`pageerror: ${e.message.slice(0, 200)} @ ${page.url()}`));
  page.on('response', r => { if (r.status() >= 400 && !r.url().includes('_next')) L.push(`${r.status()} ${r.request().method()} ${r.url().replace(WEB,'')}`); });
}
async function doLogin(page, email) {
  await page.goto(WEB + '/sign-in', { waitUntil: 'networkidle' });
  const since = Date.now();
  await page.locator('input[type=email], input[name=email]').first().fill(email);
  await page.locator('input[type=password]').first().fill('Whin-Mkt-Local-2026');
  await page.locator('button[type=submit]').first().click();
  await page.waitForTimeout(1500);
  const code = await latestCode(email, since);
  const inputs = page.locator('input');
  const n = await inputs.count();
  if (n === 1 || n === 0) await page.locator('input').first().fill(code);
  else { const otp = page.locator('input[autocomplete=one-time-code], input[inputmode=numeric]').first(); await otp.fill(code); }
  const btn = page.locator('button[type=submit]').first();
  if (await btn.isVisible().catch(()=>false)) await btn.click().catch(()=>{});
  await page.waitForURL(u => !u.toString().includes('/sign-in'), { timeout: 15000 });
  await page.waitForLoadState('networkidle');
}
export async function shot(page, name, full = true) { await page.screenshot({ path: DIR + name + '.png', fullPage: full }); }
export async function text(page) { return (await page.locator('main').innerText().catch(() => page.locator('body').innerText())).replace(/\n{2,}/g, '\n'); }
export async function api(page, method, path, body) {
  const r = await page.request.fetch(WEB + '/api/v1' + path, { method, data: body, headers: { 'content-type': 'application/json' } });
  let j; try { j = await r.json(); } catch { j = await r.text(); }
  return { status: r.status(), body: j };
}
export async function controls(page) {
  return page.evaluate(() => {
    const out = [];
    document.querySelectorAll('main input, main select, main textarea, main button, main a[href]').forEach(el => {
      if (el.offsetParent === null && el.type !== 'hidden') return;
      const lab = el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.placeholder || el.innerText || '';
      out.push(`${el.tagName.toLowerCase()}${el.type ? '[' + el.type + ']' : ''}${el.name ? ' name=' + el.name : ''}${el.disabled ? ' DISABLED' : ''} "${lab.trim().slice(0, 60).replace(/\n/g, ' ')}"${el.tagName === 'A' ? ' -> ' + el.getAttribute('href') : ''}${el.tagName==='SELECT'? ' opts=' + [...el.options].map(o=>o.value+':'+o.text).join('|').slice(0,200):''}`);
    });
    return out.join('\n');
  });
}
