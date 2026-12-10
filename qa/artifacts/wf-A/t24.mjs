import { chromium, login, shot, text, controls, logs, api } from './lib.mjs';
import { makeCampaign } from './camp.mjs';
const b = await chromium.launch({ headless: true });
const { page: pg } = await login(b, 'marketer@lotusretail.test');
const u = await makeCampaign(pg, { name: 'WF-A small campaign', budget: 5000, verbose: true, tag: '51' });
console.log('URL', u); await shot(pg, '52-campaign-small-submitted');
console.log((await text(pg)).slice(0, 1200)); console.log(await controls(pg));
await b.close(); console.log(JSON.stringify(logs));
