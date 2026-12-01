import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { ApiError } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { Database } from '../../database/database.js';
import { AuditService } from '../audit/audit.service.js';
import type { BrandInput, CompanySettings, Country, Jurisdiction, NumberFormat } from './company-input.js';

export type Company = CompanySettings & { id: string; updatedAt: string };
export type Brand = {
  id: string;
  name: string;
  defaultLanguage: Language;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
};

type CompanyRow = {
  id: string;
  legal_name: string;
  display_name: string;
  country: Country;
  currency: string;
  time_zone: string;
  fiscal_year_start_month: number;
  jurisdiction: Jurisdiction | null;
  number_format: NumberFormat;
  updated_at: Date;
};
type BrandRow = {
  id: string;
  name: string;
  default_language: Language;
  status: Brand['status'];
  created_at: Date;
  updated_at: Date;
};

const COMPANY_COLUMNS =
  'id, legal_name, display_name, country, currency, time_zone, fiscal_year_start_month, jurisdiction, number_format, updated_at';
const BRAND_COLUMNS = 'id, name, default_language, status, created_at, updated_at';

const COLUMN_OF: Record<keyof CompanySettings, string> = {
  legalName: 'legal_name',
  displayName: 'display_name',
  country: 'country',
  currency: 'currency',
  timeZone: 'time_zone',
  fiscalYearStartMonth: 'fiscal_year_start_month',
  jurisdiction: 'jurisdiction',
  numberFormat: 'number_format',
};

function toCompany(row: CompanyRow): Company {
  return {
    id: row.id,
    legalName: row.legal_name,
    displayName: row.display_name,
    country: row.country,
    currency: row.currency,
    timeZone: row.time_zone,
    fiscalYearStartMonth: row.fiscal_year_start_month,
    jurisdiction: row.jurisdiction,
    numberFormat: row.number_format,
    updatedAt: row.updated_at.toISOString(),
  };
}

function toBrand(row: BrandRow): Brand {
  return {
    id: row.id,
    name: row.name,
    defaultLanguage: row.default_language,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** What the audit log keeps of the company: its settings, not the bookkeeping columns. */
function companyValues(company: Company): Record<string, unknown> {
  const { id: _id, updatedAt: _updatedAt, ...settings } = company;
  return settings;
}

function brandValues(brand: Brand): Record<string, unknown> {
  return { name: brand.name, defaultLanguage: brand.defaultLanguage, status: brand.status };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A made-up or malformed id is simply "not found". */
export function checkId(id: string): void {
  if (!UUID.test(id)) throw ApiError.notFound();
}

/** A brand name another brand of the company already has. */
function nameTaken(error: unknown): boolean {
  const pgError = error as { code?: string; constraint?: string };
  return pgError.code === '23505' && pgError.constraint === 'brands_name_unique';
}

/**
 * The company and its brands (M00-04). Everything runs inside the company's own transaction
 * (Database.inTenant), so row-level security hides every other company: an id of another company
 * is "not found", never "forbidden".
 */
@Injectable()
export class CompanyService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  get(tenantId: string, id = tenantId): Promise<Company> {
    checkId(id);
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<CompanyRow>(`SELECT ${COMPANY_COLUMNS} FROM tenant.companies WHERE id = $1`, [id]);
      if (!rows[0]) throw ApiError.notFound();
      return toCompany(rows[0]);
    });
  }

  update(tenantId: string, userId: string, changes: Partial<CompanySettings>): Promise<Company> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows: current } = await client.query<CompanyRow>(`SELECT ${COMPANY_COLUMNS} FROM tenant.companies WHERE id = $1 FOR UPDATE`, [
        tenantId,
      ]);
      if (!current[0]) throw ApiError.notFound();
      const entries = Object.entries(changes) as [keyof CompanySettings, unknown][];
      const sets = entries.map(([field], index) => `${COLUMN_OF[field]} = $${index + 3}`);
      const { rows } = await client.query<CompanyRow>(
        `UPDATE tenant.companies SET ${[...sets, 'updated_by = $2', 'updated_at = now()'].join(', ')}
          WHERE id = $1 RETURNING ${COMPANY_COLUMNS}`,
        [tenantId, userId, ...entries.map(([, value]) => value)],
      );
      if (!rows[0]) throw ApiError.notFound();
      const after = toCompany(rows[0]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'company', id: after.id, label: after.displayName },
        before: companyValues(toCompany(current[0])),
        after: companyValues(after),
      });
      return after;
    });
  }

  brands(tenantId: string): Promise<Brand[]> {
    return this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<BrandRow>(`SELECT ${BRAND_COLUMNS} FROM tenant.brands ORDER BY status, lower(name)`);
      return rows.map(toBrand);
    });
  }

  brand(tenantId: string, id: string): Promise<Brand> {
    checkId(id);
    return this.database.inTenant(tenantId, async (client) => toBrand(await this.brandRow(client, id)));
  }

  createBrand(tenantId: string, userId: string, input: BrandInput): Promise<Brand> {
    return this.database.inTenant(tenantId, async (client) => {
      try {
        const { rows } = await client.query<BrandRow>(
          `INSERT INTO tenant.brands (name, default_language, created_by, updated_by)
           VALUES ($1, $2, $3, $3) RETURNING ${BRAND_COLUMNS}`,
          [input.name, input.defaultLanguage ?? 'en', userId],
        );
        const brand = toBrand(rows[0]!);
        await this.audit.record(client, { action: 'create', record: { type: 'brand', id: brand.id, label: brand.name }, after: brandValues(brand) });
        return brand;
      } catch (error) {
        if (nameTaken(error)) throw ApiError.invalidFields([{ field: 'name', code: 'brand_name_taken' }]);
        throw error;
      }
    });
  }

  updateBrand(tenantId: string, userId: string, id: string, input: BrandInput): Promise<Brand> {
    checkId(id);
    return this.database.inTenant(tenantId, async (client) => {
      // One brand change at a time per company, so two archives can't both pass the guard.
      await client.query('SELECT 1 FROM tenant.companies WHERE id = $1 FOR UPDATE', [tenantId]);
      const current = await this.brandRow(client, id);
      if (input.status === 'archived' && current.status === 'active') {
        const { rows } = await client.query<{ others: number }>(
          `SELECT count(*)::int AS others FROM tenant.brands WHERE status = 'active' AND id <> $1`,
          [id],
        );
        if (rows[0]!.others === 0) throw new ApiError(409, 'last_active_brand');
      }
      try {
        const { rows } = await client.query<BrandRow>(
          `UPDATE tenant.brands
              SET name = coalesce($2, name), default_language = coalesce($3, default_language),
                  status = coalesce($4, status), updated_by = $5, updated_at = now()
            WHERE id = $1 RETURNING ${BRAND_COLUMNS}`,
          [id, input.name ?? null, input.defaultLanguage ?? null, input.status ?? null, userId],
        );
        const before = toBrand(current);
        const brand = toBrand(rows[0]!);
        // Archiving and restoring have their own actions, so the log can be filtered by them.
        const action = before.status === brand.status ? 'update' : brand.status === 'archived' ? 'archive' : 'restore';
        await this.audit.record(client, {
          action,
          record: { type: 'brand', id: brand.id, label: brand.name },
          before: brandValues(before),
          after: brandValues(brand),
        });
        return brand;
      } catch (error) {
        if (nameTaken(error)) throw ApiError.invalidFields([{ field: 'name', code: 'brand_name_taken' }]);
        throw error;
      }
    });
  }

  private async brandRow(client: pg.PoolClient, id: string): Promise<BrandRow> {
    const { rows } = await client.query<BrandRow>(`SELECT ${BRAND_COLUMNS} FROM tenant.brands WHERE id = $1`, [id]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }
}
