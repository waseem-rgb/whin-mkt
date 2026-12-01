// Starts the web app's development server on WEB_PORT from the repository's .env (3200 if not set).
// Webpack in development, as in WHIN-Finance (Safari kept stale stylesheets with Turbopack).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const envFile = new URL('../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const port = String(Number(process.env.WEB_PORT ?? 3200));
const child = spawn('next', ['dev', '--webpack', '--hostname', '127.0.0.1', '--port', port], { stdio: 'inherit', shell: true });
child.on('exit', (code) => process.exit(code ?? 0));
