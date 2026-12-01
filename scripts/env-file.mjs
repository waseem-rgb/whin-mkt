// Keeps this copy's .env in step with .env.example: creates it the first time, and later adds any
// setting a new story introduced (with its example value) without touching values already there.
import { appendFileSync, copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';

const keysOf = (text) =>
  new Set(text.split('\n').map((line) => /^\s*([A-Z0-9_]+)\s*=/.exec(line)?.[1]).filter(Boolean));

/** Returns the names of settings that were added (empty when .env was already complete). */
export function ensureEnvFile(root = ROOT) {
  const envFile = join(root, '.env');
  const example = join(root, '.env.example');
  if (!existsSync(envFile)) {
    copyFileSync(example, envFile);
    return ['(created from .env.example)'];
  }
  const have = keysOf(readFileSync(envFile, 'utf8'));
  const missing = readFileSync(example, 'utf8')
    .split('\n')
    .filter((line) => {
      const key = /^\s*([A-Z0-9_]+)\s*=/.exec(line)?.[1];
      return key && !have.has(key);
    });
  if (missing.length) {
    appendFileSync(envFile, `\n# Added from .env.example on ${new Date().toISOString().slice(0, 10)}\n${missing.join('\n')}\n`);
  }
  return missing.map((line) => line.split('=')[0].trim());
}
