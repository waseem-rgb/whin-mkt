// pnpm stop:all — stops WHIN-MKT's dev servers (only processes started from this folder) and its
// Docker services. Data in the database is kept.
import { execSync } from 'node:child_process';
import { sep } from 'node:path';
import { ROOT } from './lib.mjs';

const sh = (cmd) => {
  try {
    return execSync(cmd, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
};

let stopped = 0;
for (const port of [process.env.WEB_PORT ?? 3200, process.env.API_PORT ?? 4200, process.env.WORKSPACE_PORT ?? 5180]) {
  for (const pid of sh(`lsof -ti tcp:${port} -sTCP:LISTEN`).split('\n').filter(Boolean)) {
    // Only stop a process whose working folder is this repository (never WHIN-Finance's).
    const cwd = sh(`lsof -a -p ${pid} -d cwd -Fn`).split('\n').find((line) => line.startsWith('n'))?.slice(1) ?? '';
    if (cwd === ROOT || cwd.startsWith(ROOT + sep)) {
      process.kill(Number(pid), 'SIGTERM');
      stopped++;
    }
  }
}
console.log(`Stopped ${stopped} dev server process(es).`);
execSync('docker compose stop', { cwd: ROOT, stdio: 'inherit' });
