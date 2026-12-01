// pnpm test — every automated test: workflow tooling, the workspace server, whin-ui, web and API.
// The API tests need the local database (pnpm start:all, or `docker compose up -d --wait`).
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';

// A fresh copy has no .env yet: use the local example values (as pnpm start:all does).
if (!existsSync(join(ROOT, '.env'))) copyFileSync(join(ROOT, '.env.example'), join(ROOT, '.env'));

const steps = [
  ['workflow + workspace', 'node --disable-warning=ExperimentalWarning --test "scripts/*.test.mjs" "tools/workspace/*.test.mjs"'],
  ['whin-ui', 'pnpm --filter @whinora/whin-ui test'],
  ['web', 'pnpm --filter @whin-mkt/web test'],
  ['api', 'pnpm --filter @whin-mkt/api test'],
];

const only = process.argv[2];
let failed = [];
for (const [name, cmd] of steps) {
  if (only && only !== name) continue;
  console.log(`\n▶ ${name}`);
  try {
    execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
  } catch {
    failed.push(name);
  }
}
if (failed.length) {
  console.error(`\n✗ Tests failed: ${failed.join(', ')}`);
  process.exit(1);
}
console.log('\n✓ All tests passed.');
