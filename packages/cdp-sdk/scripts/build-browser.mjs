// Writes the browser file the web app serves at /sdk/whin-cdp.js (an ES module, no imports) from
// src/core.ts. core.test.ts fails when the served file is out of date: run this after a change.
import { readFileSync, writeFileSync } from 'node:fs';
import { browserBundle } from './browser-bundle.mjs';

const here = new URL('..', import.meta.url);
const out = new URL('../../apps/web/public/sdk/whin-cdp.js', here);
writeFileSync(out, browserBundle(readFileSync(new URL('src/core.ts', here), 'utf8')));
console.log(`Wrote ${out.pathname}`);
