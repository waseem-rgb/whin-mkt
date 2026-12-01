// Company settings (M00-04): defaults from the country, and the checks on every change.
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';

export const COUNTRIES = ['IN', 'AE'] as const;
export type Country = (typeof COUNTRIES)[number];
export const JURISDICTIONS = ['mainland', 'difc', 'adgm'] as const;
export type Jurisdiction = (typeof JURISDICTIONS)[number];
export const NUMBER_FORMATS = ['lakh', 'international'] as const;
export type NumberFormat = (typeof NUMBER_FORMATS)[number];

export type CompanySettings = {
  legalName: string;
  displayName: string;
  country: Country;
  currency: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  jurisdiction: Jurisdiction | null;
  numberFormat: NumberFormat;
};

/**
 * What a new company starts with, by country: India — INR, Asia/Kolkata, fiscal year from April,
 * lakh grouping; UAE — AED, Asia/Dubai, January, international grouping, mainland. The country pack
 * engine (M00-07) will own these defaults; until then they live here.
 */
export function countryDefaults(country: Country): Omit<CompanySettings, 'legalName' | 'displayName' | 'country'> {
  return country === 'IN'
    ? { currency: 'INR', timeZone: 'Asia/Kolkata', fiscalYearStartMonth: 4, jurisdiction: null, numberFormat: 'lakh' }
    : { currency: 'AED', timeZone: 'Asia/Dubai', fiscalYearStartMonth: 1, jurisdiction: 'mainland', numberFormat: 'international' };
}

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
/** Any IANA time zone the runtime knows, by any of its names (Asia/Kolkata and Asia/Calcutta). */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Collects field problems and throws them all at once (400 validation_failed). */
export class Checker {
  readonly problems: FieldProblem[] = [];

  text(body: Record<string, unknown>, field: string, max: number): string | undefined {
    const value = body[field];
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !value.trim()) {
      this.problems.push({ field, code: 'field_required' });
      return undefined;
    }
    if (value.trim().length > max) {
      this.problems.push({ field, code: 'field_too_long' });
      return undefined;
    }
    return value.trim();
  }

  choice<T extends string | number>(body: Record<string, unknown>, field: string, allowed: readonly T[]): T | undefined {
    const value = body[field];
    if (value === undefined) return undefined;
    if (!allowed.includes(value as T)) {
      this.problems.push({ field, code: 'invalid_choice' });
      return undefined;
    }
    return value as T;
  }

  require(field: string, value: unknown): void {
    if (value === undefined && !this.problems.some((problem) => problem.field === field)) {
      this.problems.push({ field, code: 'field_required' });
    }
  }

  done(): void {
    if (this.problems.length) throw ApiError.invalidFields(this.problems);
  }
}

export function bodyOf(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'bad_request');
  return body as Record<string, unknown>;
}

/** The changes an owner may make to a company. The country never changes after creation. */
export function companyChanges(body: unknown, country: Country): Partial<CompanySettings> {
  const input = bodyOf(body);
  const check = new Checker();
  const changes: Partial<CompanySettings> = {
    legalName: check.text(input, 'legalName', 200),
    displayName: check.text(input, 'displayName', 120),
    currency: check.choice(input, 'currency', [...CURRENCIES]),
    timeZone: input.timeZone === undefined || isTimeZone(input.timeZone) ? (input.timeZone as string | undefined) : undefined,
    fiscalYearStartMonth: check.choice(input, 'fiscalYearStartMonth', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
    numberFormat: check.choice(input, 'numberFormat', NUMBER_FORMATS),
  };
  if (input.timeZone !== undefined && !isTimeZone(input.timeZone)) check.problems.push({ field: 'timeZone', code: 'invalid_choice' });
  if (input.country !== undefined && input.country !== country) check.problems.push({ field: 'country', code: 'invalid_choice' });
  if (input.jurisdiction !== undefined) {
    // Only UAE companies have a jurisdiction.
    changes.jurisdiction = country === 'AE' ? check.choice(input, 'jurisdiction', JURISDICTIONS) : undefined;
    if (country !== 'AE' && input.jurisdiction !== null) check.problems.push({ field: 'jurisdiction', code: 'invalid_choice' });
  }
  check.done();
  return Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) as Partial<CompanySettings>;
}

export type BrandInput = { name?: string; defaultLanguage?: Language; status?: 'active' | 'archived' };

export function brandInput(body: unknown, creating: boolean): BrandInput {
  const input = bodyOf(body);
  const check = new Checker();
  const brand: BrandInput = {
    name: check.text(input, 'name', 120),
    defaultLanguage: check.choice(input, 'defaultLanguage', LANGUAGES),
    status: creating ? undefined : check.choice(input, 'status', ['active', 'archived'] as const),
  };
  if (creating) check.require('name', brand.name);
  check.done();
  return brand;
}
