// M02-07: `pnpm --filter @whin-mkt/api eval:live [--yes] [--agents audience,content,copilot,insights]`.
// Runs the golden sets against the AI provider configured in this copy's .env (real money): the
// first run without --yes only prints the estimated cost. Never part of pnpm test.
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const at = args.indexOf('--agents');
const agents = args.find((arg) => arg.startsWith('--agents='))?.slice('--agents='.length) ?? (at >= 0 ? (args[at + 1] ?? '') : '');
const env = { ...process.env, EVAL_LIVE: '1', EVAL_CONFIRMED: args.includes('--yes') ? '1' : '0', EVAL_AGENTS: agents };
const result = spawnSync('pnpm', ['exec', 'vitest', 'run', '-c', 'vitest.eval.config.ts', '--reporter=dot', '--silent=false'], { stdio: 'inherit', env, cwd: new URL('..', import.meta.url).pathname });
process.exit(result.status ?? 1);
