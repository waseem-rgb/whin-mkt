// M27-02: journey, page and offer tests (WD-384). Pure: reading the input, the arm of a person or a
// visitor (a stable hash: the same one every time), and the per-factor results of a multivariate
// A/B test. No database, no clock.
import type { FieldProblem } from '../../errors/api-error.js';
import { isPlainName } from '../campaigns/name-rules.js';
import { bucketOf } from '../personal/personal-rules.js';
import { type Method, METHODS } from './stats-rules.js';

export const TEST_KINDS = ['journey', 'page', 'offer'] as const;
export type TestKind = (typeof TEST_KINDS)[number];
export const TEST_STATUSES = ['draft', 'running', 'completed', 'stopped'] as const;
export type TestStatus = (typeof TEST_STATUSES)[number];
export const ARM_LABELS = ['A', 'B', 'C', 'D'] as const;
export const MIN_ARMS = 2;
export const MAX_ARMS = 4;
/** Days after entering (journey) or being shown (offer) in which a purchase counts. */
export const OUTCOME_DAYS = { min: 1, max: 60, default: 7 } as const;

export type TestInput = { name?: string; kind?: TestKind; arms?: string[]; outcomeDays?: number; method?: Method; /* M27-04 */ bandit?: boolean };
const FIELDS = ['name', 'kind', 'arms', 'outcomeDays', 'method', 'bandit'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads the fields that are there (create: all needed; change: any). Unknown fields are refused. */
export function readTestInput(body: unknown, problems: FieldProblem[]): TestInput {
  const out: TestInput = {};
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    problems.push({ field: 'body', code: 'field_invalid' });
    return out;
  }
  const raw = body as Record<string, unknown>;
  for (const key of Object.keys(raw)) if (!(FIELDS as readonly string[]).includes(key)) problems.push({ field: key, code: 'field_invalid' });
  if ('name' in raw) {
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) problems.push({ field: 'name', code: 'field_required' });
    else if (name.length > 120 || !isPlainName(name)) problems.push({ field: 'name', code: 'field_invalid' });
    else out.name = name;
  }
  if ('kind' in raw) {
    if ((TEST_KINDS as readonly unknown[]).includes(raw.kind)) out.kind = raw.kind as TestKind;
    else problems.push({ field: 'kind', code: 'field_invalid' });
  }
  if ('method' in raw) {
    if ((METHODS as readonly unknown[]).includes(raw.method)) out.method = raw.method as Method;
    else problems.push({ field: 'method', code: 'field_invalid' });
  }
  if ('bandit' in raw) {
    if (typeof raw.bandit === 'boolean') out.bandit = raw.bandit;
    else problems.push({ field: 'bandit', code: 'field_invalid' });
  }
  if ('outcomeDays' in raw) {
    const days = raw.outcomeDays;
    if (typeof days === 'number' && Number.isInteger(days) && days >= OUTCOME_DAYS.min && days <= OUTCOME_DAYS.max) out.outcomeDays = days;
    else problems.push({ field: 'outcomeDays', code: 'field_invalid' });
  }
  if ('arms' in raw) {
    const arms = raw.arms;
    if (!Array.isArray(arms) || arms.length < MIN_ARMS || arms.length > MAX_ARMS) problems.push({ field: 'arms', code: 'experiment_arm_count' });
    else if (arms.some((arm) => typeof arm !== 'string' || !UUID.test(arm))) problems.push({ field: 'arms', code: 'field_invalid' });
    else if (new Set(arms.map((arm: string) => arm.toLowerCase())).size !== arms.length) problems.push({ field: 'arms', code: 'experiment_arms_same' });
    else out.arms = arms.map((arm: string) => arm.toLowerCase());
  }
  return out;
}

/**
 * The arm of a person or a visitor: a stable hash of the test and the key against the shares
 * (even unless a bandit changed them, M27-04), so the same key gets the same arm while the shares
 * stay the same.
 */
export function armOf(testId: string, key: string, shares: readonly number[]): number {
  const total = shares.reduce((sum, share) => sum + share, 0);
  if (shares.length === 0 || total <= 0) return 0;
  const point = (bucketOf(`experiment:${testId}`, key) / 10_000) * total;
  let running = 0;
  for (let index = 0; index < shares.length; index += 1) {
    running += shares[index]!;
    if (point < running) return index;
  }
  return shares.length - 1;
}

export const evenShares = (arms: number) => Array.from({ length: arms }, () => 1 / arms);

// ------------------------------------------------------------ multivariate (A/B tests)

export type Cell = { label: string; subject: string; content: string };
export type CellFigures = { label: string; n: number; x: number };
export type Level = { value: string; n: number; x: number; rate: number | null };
export type Factors = { subject: Level[]; content: Level[] };

/** The distinct subjects and contents of a multivariate test, in the order they first appear. */
export function levelsOf(cells: readonly Cell[]): { subjects: string[]; contents: string[] } {
  const subjects: string[] = [];
  const contents: string[] = [];
  for (const cell of cells) {
    if (!subjects.some((s) => s.toLowerCase() === cell.subject.toLowerCase())) subjects.push(cell.subject);
    if (!contents.includes(cell.content)) contents.push(cell.content);
  }
  return { subjects, contents };
}

/** A full grid: 2–3 subjects × 2–3 contents, every combination exactly once (4 to 9 cells). */
export function isFullGrid(cells: readonly Cell[]): boolean {
  const { subjects, contents } = levelsOf(cells);
  if (subjects.length < 2 || subjects.length > 3 || contents.length < 2 || contents.length > 3) return false;
  if (cells.length !== subjects.length * contents.length) return false;
  const seen = new Set(cells.map((cell) => `${cell.subject.toLowerCase()}\u0000${cell.content}`));
  return seen.size === cells.length;
}

/**
 * Per factor: each version's figures summed over the other factor's versions (with an even grid
 * this is each version's average over the other factor).
 */
export function factorsOf(cells: readonly Cell[], figures: readonly CellFigures[]): Factors {
  const { subjects, contents } = levelsOf(cells);
  const byLabel = new Map(figures.map((f) => [f.label, f]));
  const level = (value: string, match: (cell: Cell) => boolean): Level => {
    let n = 0;
    let x = 0;
    for (const cell of cells.filter(match)) {
      const f = byLabel.get(cell.label);
      if (f) {
        n += f.n;
        x += f.x;
      }
    }
    return { value, n, x, rate: n > 0 ? x / n : null };
  };
  return {
    subject: subjects.map((s) => level(s, (cell) => cell.subject.toLowerCase() === s.toLowerCase())),
    content: contents.map((c) => level(c, (cell) => cell.content === c)),
  };
}
