// pnpm sync:whin-ui — copies @whinora/whin-ui from the WHIN-Finance repository into packages/whin-ui.
// Owner decision (1 Dec 2026): WHIN-MKT keeps its own copy. Components WHIN-MKT adds live in
// src/mkt/ and are kept across syncs; everything else is replaced by Finance's version.
// Usage: node scripts/sync-whin-ui.mjs [path-to-whinora-finance]
import { cpSync, rmSync, existsSync, writeFileSync, readdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { ROOT } from './lib.mjs';

const finance = resolve(process.argv[2] || process.env.WHIN_FINANCE_DIR || join(ROOT, '..', '..', 'whinora-finance'));
const from = join(finance, 'packages', 'whin-ui');
const to = join(ROOT, 'packages', 'whin-ui');
if (!existsSync(join(from, 'src', 'index.ts'))) { console.error(`✗ No whin-ui at ${from}. Pass the WHIN-Finance folder.`); process.exit(1); }

const keep = join(to, 'src', 'mkt');
const saved = existsSync(keep) ? join(ROOT, '.whin-ui-mkt-keep') : null;
if (saved) { rmSync(saved, { recursive: true, force: true }); cpSync(keep, saved, { recursive: true }); }
for (const d of ['src', 'test']) rmSync(join(to, d), { recursive: true, force: true });
for (const f of ['src', 'test', 'tsconfig.json', 'vitest.config.ts']) cpSync(join(from, f), join(to, f), { recursive: true });
if (saved) { cpSync(saved, keep, { recursive: true }); rmSync(saved, { recursive: true, force: true }); }

// WHIN-MKT's few, small changes to Finance's files (e.g. extra app icons) live as patches and are
// applied again after every copy. If Finance changed the same lines, stop: update the patch by hand.
const patchDir = join(to, 'patches');
const patches = existsSync(patchDir) ? readdirSync(patchDir).filter((f) => f.endsWith('.patch')).sort() : [];
for (const patch of patches) {
  try {
    execSync(`patch -p1 --forward --silent < "${join(patchDir, patch)}"`, { cwd: to, stdio: 'pipe' });
  } catch (error) {
    console.error(`✗ Patch ${patch} no longer fits Finance's whin-ui. Fix it, then sync again.\n${error.stdout ?? ''}`);
    process.exit(1);
  }
}

// whin-ui's tests read the Finance UI guidelines (docs/design/ui-guidelines.md, a link to this file).
cpSync(join(finance, 'docs', 'design', 'ui-guidelines.md'), join(ROOT, 'design', 'finance-ui-guidelines.md'));

let commit = 'unknown';
try { commit = execSync('git rev-parse --short HEAD', { cwd: finance }).toString().trim(); } catch {}
const files = readdirSync(join(to, 'src', 'components')).length;
writeFileSync(join(to, 'SOURCE.md'), `# Source of this copy\n\nCopied from WHIN-Finance \`packages/whin-ui\` at commit \`${commit}\` on ${new Date().toISOString().slice(0, 10)} by \`pnpm sync:whin-ui\`.\n\n- Do not edit Finance's files here; change them in WHIN-Finance and sync again.\n- WHIN-MKT's own components go in \`src/mkt/\` (kept across syncs) and are exported from \`src/mkt/index.ts\`.\n- WHIN-MKT's changes to Finance's files are kept as \`patches/*.patch\` and re-applied after every sync (today: extra app icons in \`src/mkt/icons.ts\`, and the date picker closing after a pick in Safari).\n`);
console.log(`✓ whin-ui synced from ${finance} @ ${commit} (${files} component files, ${patches.length} WHIN-MKT patch(es)).`);
