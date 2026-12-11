// pnpm test — every automated test: workflow tooling, the workspace server, whin-ui, web and API.
// The API tests need the local database (pnpm start:all, or `docker compose up -d --wait`).
import { execSync } from 'node:child_process';
import { ensureEnvFile } from './env-file.mjs';
import { ROOT } from './lib.mjs';

// A fresh copy has no .env yet, and new stories add settings: keep .env in step with .env.example.
ensureEnvFile();

const steps = [
  ['workflow + workspace', 'node --disable-warning=ExperimentalWarning --test "scripts/*.test.mjs" "tools/workspace/*.test.mjs"'],
  ['whin-ui', 'pnpm --filter @whinora/whin-ui test'],
  ['cdp-sdk', 'pnpm --filter @whin-mkt/cdp-sdk test'],
  ['connector-sdk', 'pnpm --filter @whin-mkt/connector-sdk test'],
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
