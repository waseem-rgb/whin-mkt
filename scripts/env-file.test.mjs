import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureEnvFile } from './env-file.mjs';

test('.env is created, then only missing settings are added; existing values are kept', () => {
  const dir = mkdtempSync(join(tmpdir(), 'whinmkt-env-'));
  writeFileSync(join(dir, '.env.example'), '# comment\nA=1\nB=2\n');
  assert.deepEqual(ensureEnvFile(dir), ['(created from .env.example)']);
  writeFileSync(join(dir, '.env'), 'A=mine\n');
  assert.deepEqual(ensureEnvFile(dir), ['B']);
  const env = readFileSync(join(dir, '.env'), 'utf8');
  assert.match(env, /^A=mine$/m);
  assert.match(env, /^B=2$/m);
  assert.deepEqual(ensureEnvFile(dir), []);
});
