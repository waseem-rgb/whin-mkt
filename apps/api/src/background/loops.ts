// M19-01: background work as named loops. Each module registers its loop (name, interval, the async
// work) instead of starting its own timer; the runner (BackgroundLoopsService) starts them only in a
// process whose PROCESS_ROLE runs background work ("worker", or "all" for local development and one-
// server sites) and never under tests (tests call the work themselves). Before each run the process
// takes the loop's lease in platform.loops, so a loop runs on one process at a time across servers.

export type Loop = {
  /** Lower-case dotted name, e.g. "email.dispatch". */
  name: string;
  /** Time between the starts of two runs. */
  everyMs: number;
  /** First run this long after start (default: one interval, at most a minute). */
  firstAfterMs?: number;
  /** Run once only (after firstAfterMs), e.g. building what was never built. */
  once?: boolean;
  /** How long a run may hold the lease before another process may take over (default 10 minutes). */
  leaseMs?: number;
  /**
   * Runs on every background process at once, with no lease (M19-02: the job queue, whose own
   * claiming keeps the processes apart). Its runs are still recorded.
   */
  concurrent?: boolean;
  run: () => Promise<unknown>;
};

const registry = new Map<string, Loop>();

/** Registers (or replaces) a loop. Called from a module's onModuleInit. */
export function registerLoop(loop: Loop): void {
  if (!/^[a-z][a-z0-9.-]{1,79}$/.test(loop.name)) throw new Error(`Bad loop name: ${loop.name}`);
  registry.set(loop.name, loop);
}

export function registeredLoops(): Loop[] {
  return [...registry.values()];
}

export type ProcessRole = 'api' | 'worker' | 'all';

/** PROCESS_ROLE: "api" (web only), "worker" (background only) or "all" (both; the default). */
export function processRole(env: NodeJS.ProcessEnv = process.env): ProcessRole {
  const value = env.PROCESS_ROLE?.trim().toLowerCase();
  return value === 'api' || value === 'worker' ? value : 'all';
}

/** Whether this process runs background loops (never under tests). */
export function runsBackground(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'test' || env.VITEST) return false;
  return processRole(env) !== 'api';
}
