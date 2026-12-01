// M00-07: small helpers that read untrusted data (a pack file, rule parameters, a request body)
// and collect every problem with its path, instead of stopping at the first one.

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** `YYYY-MM-DD` that is a real calendar day. */
export function isIsoDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** `HH:MM`, 00:00 to 23:59. */
export const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Reads one object and records problems as "<path>.<key>: <what is wrong>". */
export class Reader {
  constructor(
    readonly value: Record<string, unknown>,
    readonly path: string,
    readonly problems: string[],
  ) {}

  /** A reader for `value` at `path`, or undefined (with a problem) when it is not an object. */
  static of(value: unknown, path: string, problems: string[]): Reader | undefined {
    if (isObject(value)) return new Reader(value, path, problems);
    problems.push(`${path}: must be an object`);
    return undefined;
  }

  at(key: string): string {
    return this.path ? `${this.path}.${key}` : key;
  }

  problem(key: string, text: string): void {
    this.problems.push(`${this.at(key)}: ${text}`);
  }

  string(
    key: string,
    options: { pattern?: RegExp; day?: boolean; oneOf?: readonly string[]; optional?: boolean } = {},
  ): string {
    const value = this.value[key];
    if (value === undefined && options.optional) return '';
    if (typeof value !== 'string' || value.trim() === '') {
      this.problem(key, 'must be a non-empty text');
      return '';
    }
    if (options.pattern && !options.pattern.test(value)) this.problem(key, `must match ${options.pattern}`);
    if (options.day && !isIsoDay(value)) this.problem(key, 'must be a date written YYYY-MM-DD');
    if (options.oneOf && !options.oneOf.includes(value)) this.problem(key, `must be one of ${options.oneOf.join(', ')}`);
    return value;
  }

  number(key: string, options: { min?: number; integer?: boolean } = {}): number {
    const value = this.value[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      this.problem(key, 'must be a number');
      return 0;
    }
    if (options.integer && !Number.isInteger(value)) this.problem(key, 'must be a whole number');
    if (options.min !== undefined && value < options.min) this.problem(key, `must be at least ${options.min}`);
    return value;
  }

  boolean(key: string, options: { optional?: boolean } = {}): boolean {
    const value = this.value[key];
    if (value === undefined && options.optional) return false;
    if (typeof value !== 'boolean') {
      this.problem(key, 'must be true or false');
      return false;
    }
    return value;
  }

  strings(key: string, options: { oneOf?: readonly string[]; min?: number; optional?: boolean } = {}): string[] {
    const value = this.value[key];
    if (value === undefined && options.optional) return [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item === '')) {
      this.problem(key, 'must be a list of texts');
      return [];
    }
    if (options.min !== undefined && value.length < options.min) this.problem(key, `needs at least ${options.min} item(s)`);
    const bad = options.oneOf ? value.filter((item: string) => !options.oneOf!.includes(item)) : [];
    if (bad.length > 0) this.problem(key, `has unknown value(s) ${bad.join(', ')}; allowed: ${options.oneOf!.join(', ')}`);
    return value as string[];
  }

  object(key: string, options: { optional?: boolean } = {}): Reader | undefined {
    const value = this.value[key];
    if (value === undefined && options.optional) return undefined;
    return Reader.of(value, this.at(key), this.problems);
  }

  /** Each item of a list as a reader (problems for items that are not objects). */
  list(key: string, options: { min?: number } = {}): Reader[] {
    const value = this.value[key];
    if (!Array.isArray(value)) {
      this.problem(key, 'must be a list');
      return [];
    }
    if (options.min !== undefined && value.length < options.min) this.problem(key, `needs at least ${options.min} item(s)`);
    return value
      .map((item, index) => Reader.of(item, `${this.at(key)}[${index}]`, this.problems))
      .filter((reader): reader is Reader => reader !== undefined);
  }
}
