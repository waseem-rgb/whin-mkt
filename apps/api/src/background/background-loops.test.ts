// M19-01: the loop registry, PROCESS_ROLE, and the runner's lease and run records.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { Database } from '../database/database.js';
import { asAdmin } from '../../test/test-app.js';
import { BackgroundLoopsService } from './background-loops.service.js';
import { type Loop, processRole, registerLoop, registeredLoops, runsBackground } from './loops.js';

const NAME = 'test.m19-loop';

describe('background loops (M19-01)', () => {
  const database = new Database(loadConfig());
  const one = new BackgroundLoopsService(database);
  const other = new BackgroundLoopsService(database);

  beforeEach(async () => {
    await asAdmin((db) => db.query(`DELETE FROM platform.loops WHERE name LIKE 'test.%'`));
  });
  afterAll(async () => {
    await asAdmin((db) => db.query(`DELETE FROM platform.loops WHERE name LIKE 'test.%'`));
    await database.pool.end();
  });

  it('reads PROCESS_ROLE (api, worker, all; default all) and never runs loops under tests', () => {
    expect(processRole({})).toBe('all');
    expect(processRole({ PROCESS_ROLE: 'API' })).toBe('api');
    expect(processRole({ PROCESS_ROLE: 'worker' })).toBe('worker');
    expect(processRole({ PROCESS_ROLE: 'nonsense' })).toBe('all');
    expect(runsBackground({ PROCESS_ROLE: 'api' })).toBe(false);
    expect(runsBackground({ PROCESS_ROLE: 'worker' })).toBe(true);
    expect(runsBackground({})).toBe(true);
    expect(runsBackground({ PROCESS_ROLE: 'worker', NODE_ENV: 'test' })).toBe(false);
    expect(runsBackground()).toBe(false);
  });

  it('keeps every module loop in the registry under its name; refuses bad names', () => {
    registerLoop({ name: NAME, everyMs: 1000, run: async () => undefined });
    expect(registeredLoops().find((loop) => loop.name === NAME)).toMatchObject({ everyMs: 1000 });
    expect(() => registerLoop({ name: 'Bad Name', everyMs: 1000, run: async () => undefined })).toThrow();
  });

  it('a run takes the lease and records ok, then a failure with its error; a crash does not escape', async () => {
    const ok: Loop = { name: NAME, everyMs: 60_000, run: async () => undefined };
    expect(await one.runOnce(ok)).toBe('ran');
    let [row] = (await asAdmin((db) => db.query('SELECT * FROM platform.loops WHERE name = $1', [NAME]))).rows;
    expect(row).toMatchObject({ last_ok: true, last_error: null, runs: '1', failures: '0', lease_owner: null });
    expect(row.last_duration_ms).toBeGreaterThanOrEqual(0);

    const failing: Loop = { name: NAME, everyMs: 60_000, run: async () => { throw new Error('provider down\nstack'); } };
    expect(await one.runOnce(failing)).toBe('ran');
    [row] = (await asAdmin((db) => db.query('SELECT * FROM platform.loops WHERE name = $1', [NAME]))).rows;
    expect(row).toMatchObject({ last_ok: false, last_error: 'provider down', runs: '2', failures: '1', lease_owner: null });
  });

  it('a second process gets "busy" while the lease is held, and takes an expired lease', async () => {
    let release!: () => void;
    const slow: Loop = { name: NAME, everyMs: 60_000, run: () => new Promise<void>((resolve) => (release = resolve)) };
    const first = one.runOnce(slow);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await other.runOnce({ ...slow, run: async () => undefined })).toBe('busy');
    const running = (await one.health()).find((item) => item.name === NAME);
    expect(running?.running).toBe(true);
    release();
    expect(await first).toBe('ran');

    // A crashed process's lease runs out: another process takes over.
    await asAdmin((db) => db.query(`UPDATE platform.loops SET lease_owner = 'gone:1', lease_until = now() - interval '1 second' WHERE name = $1`, [NAME]));
    expect(await other.runOnce({ ...slow, run: async () => undefined })).toBe('ran');
  });

  it('flags a loop not started in 3x its interval as overdue', async () => {
    await one.runOnce({ name: NAME, everyMs: 60_000, run: async () => undefined });
    const now = new Date();
    expect((await one.health(now)).find((item) => item.name === NAME)?.overdue).toBe(false);
    const later = new Date(now.getTime() + 3 * 60_000 + 5_000);
    expect((await one.health(later)).find((item) => item.name === NAME)).toMatchObject({ overdue: true, runs: 1, lastOk: true });
  });

  it('touches the heartbeat file (M19-05) after a run, at most every 10 s, and only when one is set', async () => {
    const { mkdtemp, readFile, stat } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const file = join(await mkdtemp(join(tmpdir(), 'mkt-beat-')), 'heartbeat');
    const service = new BackgroundLoopsService(database);
    await service.beat(undefined, 1_000_000);
    await expect(stat(file)).rejects.toThrow();
    await service.beat(file, 1_000_000);
    const first = await readFile(file, 'utf8');
    await service.beat(file, 1_005_000);
    expect(await readFile(file, 'utf8')).toBe(first);
    await service.beat(file, 1_011_000);
    expect(await readFile(file, 'utf8')).not.toBe(first);
  });
});
