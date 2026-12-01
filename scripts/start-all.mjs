// pnpm start:all — the whole of WHIN-MKT on this Mac:
//   1. local services in Docker (PostgreSQL, Redis, test mailbox), waiting until healthy
//   2. database migrations, then the sample companies and sign-ins (pnpm db:seed)
//   3. API (:4200), web app (:3200) and the build workspace (:5180) side by side
import { execSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import { ensureEnvFile } from './env-file.mjs';
import { ROOT } from './lib.mjs';

const added = ensureEnvFile();
if (added.length) console.log(`.env updated from .env.example: ${added.join(', ')} (local values only).`);
process.loadEnvFile(join(ROOT, '.env'));

const run = (cmd) => execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
// New stories add packages: install what the lockfile asks for (quick when nothing changed).
console.log('Checking packages…');
run('pnpm install --frozen-lockfile --prefer-offline');
console.log('Starting local services (Docker)…');
run('docker compose up -d --wait');
console.log('Updating the database…');
run('pnpm db:migrate');
console.log('Adding the sample companies and sign-ins (once)…');
run('pnpm db:seed');

const web = process.env.WEB_PORT ?? 3200;
const api = process.env.API_PORT ?? 4200;
const ws = process.env.WORKSPACE_PORT ?? 5180;
console.log(`\n  Web app      http://localhost:${web}`);
console.log(`  API          http://localhost:${api}/health`);
console.log(`  Workspace    http://localhost:${ws}  (tracker, docs, prototype)`);
console.log(`  Test mailbox http://localhost:${process.env.MAILPIT_WEB_PORT ?? 8026}\n`);

const child = spawn(
  'pnpm',
  [
    'exec', 'concurrently', '--kill-others-on-fail', '--names', 'api,web,workspace', '--prefix-colors', 'cyan,magenta,gray',
    '"pnpm --filter @whin-mkt/api dev"', '"pnpm --filter @whin-mkt/web dev"', '"node tools/workspace/server.mjs"',
  ],
  { cwd: ROOT, stdio: 'inherit', shell: true },
);
child.on('exit', (code) => process.exit(code ?? 0));
