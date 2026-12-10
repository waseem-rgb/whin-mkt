import { chromium, login, shot, log } from './lib.mjs';
const b = await chromium.launch({ headless: true });
const ctx = await login(b, 'owner@lotusretail.test');
const p = await ctx.newPage();
await p.goto('http://localhost:3200/settings/ai', { waitUntil: 'networkidle' }); await shot(p, '48-settings-ai-owner');
const t = await p.locator('main').innerText(); console.log('AI SETTINGS mentions model/provider:', (t.match(/claude|anthropic|openai|gpt|gemini|model|provider|sonnet|haiku/gi) || []).join(','), '\n', t.slice(t.indexOf('Website tracking') + 17, t.indexOf('Website tracking') + 700).replace(/\n/g, ' / '));
await p.goto('http://localhost:3200/inbox', { waitUntil: 'networkidle' }); await shot(p, '48-inbox-owner', false);
const it = await p.locator('main').innerText(); console.log('INBOX kinds:', ['Privacy', 'SLA', 'Weekly report', 'pacing', 'Pacing', 'reconnect', 'failed', 'spike'].map((k) => k + ':' + (it.split(k).length - 1)).join(' '));
const mp = await ctx.newPage(); await mp.setViewportSize({ width: 390, height: 844 });
for (const path of ['/leads/9cf1a3d3-1067-4598-a646-0a7d66f64fb3', '/journeys/18d0f540-b3aa-4de9-9e8e-c889d2f6c671', '/settings/privacy-requests']) { await mp.goto('http://localhost:3200' + path, { waitUntil: 'networkidle' }); const ov = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); console.log('390 overflow', path, ov); await shot(mp, '48-m' + path.replace(/\//g, '-').slice(0, 30), false); }
await b.close(); console.log(log.join('\n'));
