// M21-05: B2B accounts (Audience › Accounts). Companies with their website domain, industry, size
// band, country and owner; contacts join by work email domain (free mail never makes an account) or
// by hand, each with a buying-committee role; the account score 0–100 with its reasons, recalculated
// when members' events arrive (event log subscriber) and every six hours. contacts:view reads;
// contacts:edit changes (audited). Agency members see only accounts with members in their brands.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { registerLoop } from '../../background/loops.js';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { registerSubscriber } from '../../eventlog/eventlog.service.js';
import { maskEmail } from '../audit/audit-values.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { onlyActive } from '../platform/site-settings.js';
import {
  accountDomainAllowed,
  COMMITTEE_ROLES,
  type CommitteeRole,
  ENGAGED_TYPES,
  ENGAGEMENT_DAYS,
  missingRoles,
  normaliseDomain,
  scoreAccount,
  type ScoreReason,
  SIZE_BANDS,
  type SizeBand,
} from './account-rules.js';

const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const REPLAY_MS = 2 * 24 * 60 * 60_000;

export type AccountView = {
  id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  sizeBand: SizeBand | null;
  country: string | null;
  owner: { id: string; name: string } | null;
  score: number;
  reasons: ScoreReason[];
  scoredAt: string | null;
  memberCount: number;
  status: 'active' | 'archived';
  createdAt: string;
  createdBy: string | null;
};
export type AccountMemberView = { contactId: string; displayName: string; email: string | null; role: CommitteeRole; linkedVia: 'domain' | 'hand'; addedAt: string; leadScore: number | null; lastActivityAt: string | null };
export type AccountDetail = AccountView & {
  members: AccountMemberView[];
  hiddenMembers: number;
  committee: { role: CommitteeRole; count: number }[];
  missingRoles: CommitteeRole[];
  activity: { contactId: string; displayName: string; type: string; occurredAt: string; summary: Record<string, unknown> }[];
  canEdit: boolean;
};

type Row = {
  id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  size_band: SizeBand | null;
  country: string | null;
  owner_id: string | null;
  owner_name: string | null;
  score: number;
  score_reasons: ScoreReason[];
  scored_at: Date | null;
  status: 'active' | 'archived';
  created_at: Date;
  created_by_name: string | null;
  member_count: number;
};

const SELECT = `SELECT a.id, a.name, a.domain, a.industry, a.size_band, a.country, a.owner_id, u.name AS owner_name, a.score, a.score_reasons, a.scored_at,
    a.status, a.created_at, a.created_by_name, (SELECT count(*)::int FROM cdp.account_members m WHERE m.account_id = a.id) AS member_count
  FROM cdp.accounts a LEFT JOIN identity.users u ON u.id = a.owner_id`;

function view(row: Row): AccountView {
  return {
    id: row.id,
    name: row.name,
    domain: row.domain,
    industry: row.industry,
    sizeBand: row.size_band,
    country: row.country,
    owner: row.owner_id ? { id: row.owner_id, name: row.owner_name ?? '' } : null,
    score: row.score,
    reasons: row.score_reasons,
    scoredAt: row.scored_at?.toISOString() ?? null,
    memberCount: row.member_count,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    createdBy: row.created_by_name,
  };
}

type Input = { name: string; domain: string | null; industry: string | null; sizeBand: SizeBand | null; country: string | null; ownerId: string | null };

@Injectable()
export class AccountsService implements OnModuleInit {
  private readonly logger = new Logger('Accounts');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    registerSubscriber({
      name: 'cdp.accounts',
      handle: async (event, client) => {
        if (!event.contactId || event.recordedAt.getTime() < Date.now() - REPLAY_MS) return;
        // A new or changed person may belong to an account by their work email domain.
        if (event.name === 'contact.created' || (event.name === 'contact.changed' && Array.isArray(event.properties.fields) && (event.properties.fields as unknown[]).includes('email'))) {
          await this.linkByDomain(client, event.contactId);
        }
        const account = (await client.query<{ account_id: string }>('SELECT account_id FROM cdp.account_members WHERE contact_id = $1', [event.contactId])).rows[0];
        if (account) await this.rescore(client, account.account_id);
      },
    });
    registerLoop({ name: 'cdp.accounts.score', everyMs: 6 * 60 * 60_000, firstAfterMs: 20 * 60_000, run: () => this.rescoreEverywhere() });
  }

  // ------------------------------------------------------------------ scope and reading

  /** Agency: accounts with at least one member in their brands. */
  private scope(company: CompanyContext, params: unknown[]): string {
    if (company.brandIds === null) return 'TRUE';
    params.push(company.brandIds);
    return `EXISTS (SELECT 1 FROM cdp.account_members sm JOIN contacts.contacts sc ON sc.id = sm.contact_id WHERE sm.account_id = a.id AND sc.brand_ids && $${params.length}::uuid[])`;
  }

  private async row(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<Row> {
    if (!isUuid(id)) throw ApiError.notFound();
    const params: unknown[] = [id];
    const scope = this.scope(company, params);
    const { rows } = await client.query<Row>(`${SELECT} WHERE a.id = $1 AND ${scope}${lock ? ' FOR UPDATE OF a' : ''}`, params);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  async list(company: CompanyContext, query: Record<string, unknown>): Promise<{ items: AccountView[]; industries: string[]; canEdit: boolean }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const where = [`a.status = 'active'`, this.scope(company, params)];
      if (typeof query.q === 'string' && query.q.trim()) {
        params.push(`%${query.q.trim().toLowerCase().replace(/[%_\\]/g, (match) => `\\${match}`)}%`);
        where.push(`(lower(a.name) LIKE $${params.length} OR coalesce(a.domain, '') LIKE $${params.length})`);
      }
      if (typeof query.industry === 'string' && query.industry) {
        params.push(query.industry.toLowerCase());
        where.push(`lower(a.industry) = $${params.length}`);
      }
      if (typeof query.size === 'string' && (SIZE_BANDS as readonly string[]).includes(query.size)) {
        params.push(query.size);
        where.push(`a.size_band = $${params.length}`);
      }
      const minScore = Number(query.minScore);
      if (query.minScore !== undefined && Number.isInteger(minScore) && minScore >= 0 && minScore <= 100) {
        params.push(minScore);
        where.push(`a.score >= $${params.length}`);
      }
      const { rows } = await client.query<Row>(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY a.score DESC, lower(a.name) LIMIT 500`, params);
      const industries = (await client.query<{ industry: string }>(`SELECT DISTINCT industry FROM cdp.accounts WHERE status = 'active' AND industry IS NOT NULL ORDER BY industry LIMIT 100`)).rows.map((row) => row.industry);
      return { items: rows.map(view), industries, canEdit: can(company, 'contacts:edit') };
    });
  }

  /** Work email domains of the company's contacts that have no account yet (most people first). */
  async suggestions(company: CompanyContext): Promise<{ items: { domain: string; contacts: number; examples: string[] }[] }> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [];
      const brand = company.brandIds === null ? 'TRUE' : (params.push(company.brandIds), `c.brand_ids && $${params.length}::uuid[]`);
      const { rows } = await client.query<{ domain: string; contacts: number; examples: string[] }>(
        `SELECT split_part(c.email, '@', 2) AS domain, count(*)::int AS contacts, (array_agg(c.display_name ORDER BY c.created_at))[1:3] AS examples
           FROM contacts.contacts c
          WHERE c.status = 'active' AND c.erased_at IS NULL AND c.email IS NOT NULL AND ${brand}
            AND NOT EXISTS (SELECT 1 FROM cdp.accounts a WHERE a.status = 'active' AND a.domain = split_part(c.email, '@', 2))
          GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 200`,
        params,
      );
      return { items: rows.filter((row) => accountDomainAllowed(row.domain)).slice(0, 50) };
    });
  }

  async get(company: CompanyContext, id: string): Promise<AccountDetail> {
    return this.database.inTenant(company.tenantId, async (client) => {
      const account = await this.row(client, company, id);
      if (account.status !== 'active') throw ApiError.notFound();
      const { rows } = await client.query<{ contact_id: string; display_name: string; email: string | null; role: CommitteeRole; linked_via: 'domain' | 'hand'; added_at: Date; brand_ids: string[]; lead_score: number | null; last_at: Date | null }>(
        `SELECT m.contact_id, c.display_name, c.email, m.role, m.linked_via, m.added_at, c.brand_ids,
                (SELECT max(s.score) FROM scoring.scores s WHERE s.contact_id = m.contact_id) AS lead_score,
                (SELECT max(e.occurred_at) FROM contacts.events e WHERE e.contact_id = m.contact_id AND e.type = ANY($2::text[])) AS last_at
           FROM cdp.account_members m JOIN contacts.contacts c ON c.id = m.contact_id WHERE m.account_id = $1 ORDER BY m.role, lower(c.display_name)`,
        [id, ENGAGED_TYPES],
      );
      const visible = rows.filter((row) => company.brandIds === null || row.brand_ids.some((brand) => company.brandIds!.includes(brand)));
      const roles = rows.map((row) => row.role);
      const activity = visible.length
        ? (
            await client.query<{ contact_id: string; display_name: string; type: string; occurred_at: Date; summary: Record<string, unknown> }>(
              `SELECT e.contact_id, c.display_name, e.type, e.occurred_at, e.summary FROM contacts.events e JOIN contacts.contacts c ON c.id = e.contact_id
                WHERE e.contact_id = ANY($1::uuid[]) AND e.type = ANY($2::text[]) AND e.occurred_at >= now() - make_interval(days => $3)
                ORDER BY e.occurred_at DESC LIMIT 20`,
              [visible.map((row) => row.contact_id), ENGAGED_TYPES, ENGAGEMENT_DAYS],
            )
          ).rows
        : [];
      return {
        ...view(account),
        members: visible.map((row) => ({
          contactId: row.contact_id,
          displayName: row.display_name,
          email: row.email,
          role: row.role,
          linkedVia: row.linked_via,
          addedAt: row.added_at.toISOString(),
          leadScore: row.lead_score,
          lastActivityAt: row.last_at?.toISOString() ?? null,
        })),
        hiddenMembers: rows.length - visible.length,
        committee: COMMITTEE_ROLES.map((role) => ({ role, count: roles.filter((one) => one === role).length })),
        missingRoles: missingRoles(roles),
        activity: activity.map((row) => ({ contactId: row.contact_id, displayName: row.display_name, type: row.type, occurredAt: row.occurred_at.toISOString(), summary: pick(row.summary) })),
        canEdit: can(company, 'contacts:edit'),
      };
    });
  }

  /** The account a contact is in (for the profile), if the reader may see it. */
  async ofContact(company: CompanyContext, contactId: string): Promise<{ account: { id: string; name: string; score: number; role: CommitteeRole } | null }> {
    if (!isUuid(contactId)) throw ApiError.notFound();
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [contactId];
      const scope = this.scope(company, params);
      const { rows } = await client.query<{ id: string; name: string; score: number; role: CommitteeRole }>(
        `SELECT a.id, a.name, a.score, m.role FROM cdp.account_members m JOIN cdp.accounts a ON a.id = m.account_id WHERE m.contact_id = $1 AND a.status = 'active' AND ${scope}`,
        params,
      );
      return { account: rows[0] ?? null };
    });
  }

  // ------------------------------------------------------------------ changing

  private input(body: unknown, partial: boolean): Partial<Input> {
    const raw = objectWithOnly(body, ['name', 'domain', 'industry', 'sizeBand', 'country', 'ownerId']);
    const problems: FieldProblem[] = [];
    const out: Partial<Input> = {};
    if (!partial || raw.name !== undefined) {
      if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.trim().length > 200) problems.push({ field: 'name', code: 'field_required' });
      else out.name = raw.name.trim();
    }
    if (raw.domain !== undefined) {
      if (raw.domain === null || raw.domain === '') out.domain = null;
      else {
        const domain = normaliseDomain(raw.domain);
        if (!domain) problems.push({ field: 'domain', code: 'field_invalid' });
        else if (!accountDomainAllowed(domain)) problems.push({ field: 'domain', code: 'account_free_mail_domain' });
        else out.domain = domain;
      }
    }
    if (raw.industry !== undefined) {
      if (raw.industry !== null && (typeof raw.industry !== 'string' || raw.industry.trim().length > 80)) problems.push({ field: 'industry', code: 'field_invalid' });
      else out.industry = typeof raw.industry === 'string' && raw.industry.trim() ? raw.industry.trim() : null;
    }
    if (raw.sizeBand !== undefined) {
      if (raw.sizeBand !== null && !(SIZE_BANDS as readonly unknown[]).includes(raw.sizeBand)) problems.push({ field: 'sizeBand', code: 'invalid_choice' });
      else out.sizeBand = (raw.sizeBand as SizeBand | null) ?? null;
    }
    if (raw.country !== undefined) {
      if (raw.country !== null && (typeof raw.country !== 'string' || !/^[A-Z]{2}$/.test(raw.country))) problems.push({ field: 'country', code: 'invalid_choice' });
      else out.country = (raw.country as string | null) ?? null;
    }
    if (raw.ownerId !== undefined) {
      if (raw.ownerId !== null && !isUuid(raw.ownerId)) problems.push({ field: 'ownerId', code: 'invalid_choice' });
      else out.ownerId = (raw.ownerId as string | null) ?? null;
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    return out;
  }

  private async checkOwner(client: pg.PoolClient, ownerId: string | null | undefined): Promise<void> {
    if (!ownerId) return;
    const found = await client.query(`SELECT 1 FROM identity.memberships WHERE user_id = $1 AND tenant_id = current_setting('app.tenant_id')::uuid`, [ownerId]);
    if (!found.rowCount) throw ApiError.invalidFields([{ field: 'ownerId', code: 'invalid_choice' }]);
  }

  private async domainTaken(client: pg.PoolClient, domain: string | null | undefined, exceptId: string | null): Promise<void> {
    if (!domain) return;
    const { rows } = await client.query<{ id: string }>(`SELECT id FROM cdp.accounts WHERE status = 'active' AND domain = $1 AND id IS DISTINCT FROM $2`, [domain, exceptId]);
    if (rows[0]) throw new ApiError(409, 'account_domain_taken', [{ field: 'domain', code: 'account_domain_taken' }], {}, { existingAccountId: rows[0].id });
  }

  async create(company: CompanyContext, body: unknown): Promise<AccountDetail> {
    const input = this.input(body, false) as Input;
    const id = await this.database.inTenant(company.tenantId, async (client) => {
      await this.domainTaken(client, input.domain, null);
      await this.checkOwner(client, input.ownerId);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO cdp.accounts (name, domain, industry, size_band, country, owner_id, created_by, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [input.name, input.domain ?? null, input.industry ?? null, input.sizeBand ?? null, input.country ?? null, input.ownerId ?? null, company.userId, company.userName],
      );
      const accountId = rows[0]!.id;
      const linked = input.domain ? await this.linkDomain(client, accountId, input.domain, company.userName) : 0;
      await this.audit.record(client, { action: 'create', record: { type: 'account', id: accountId, label: input.name }, after: { ...input, membersLinkedByDomain: linked } });
      await this.rescore(client, accountId);
      return accountId;
    });
    return this.get(company, id);
  }

  async update(company: CompanyContext, id: string, body: unknown): Promise<AccountDetail> {
    const input = this.input(body, true);
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id, true);
      if (before.status !== 'active') throw ApiError.notFound();
      await this.domainTaken(client, input.domain, id);
      await this.checkOwner(client, input.ownerId);
      const next = {
        name: input.name ?? before.name,
        domain: input.domain !== undefined ? input.domain : before.domain,
        industry: input.industry !== undefined ? input.industry : before.industry,
        sizeBand: input.sizeBand !== undefined ? input.sizeBand : before.size_band,
        country: input.country !== undefined ? input.country : before.country,
        ownerId: input.ownerId !== undefined ? input.ownerId : before.owner_id,
      };
      await client.query(`UPDATE cdp.accounts SET name = $2, domain = $3, industry = $4, size_band = $5, country = $6, owner_id = $7, updated_at = now() WHERE id = $1`, [
        id,
        next.name,
        next.domain,
        next.industry,
        next.sizeBand,
        next.country,
        next.ownerId,
      ]);
      const linked = next.domain && next.domain !== before.domain ? await this.linkDomain(client, id, next.domain, company.userName) : 0;
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'account', id, label: next.name },
        before: { name: before.name, domain: before.domain, industry: before.industry, sizeBand: before.size_band, country: before.country, ownerId: before.owner_id },
        after: { ...next, ...(linked ? { membersLinkedByDomain: linked } : {}) },
      });
      if (linked) await this.rescore(client, id);
    });
    return this.get(company, id);
  }

  /** Delete: the account is archived and its members unlinked (audited). */
  async remove(company: CompanyContext, id: string): Promise<{ ok: true }> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.row(client, company, id, true);
      if (before.status !== 'active') throw ApiError.notFound();
      const members = await client.query('DELETE FROM cdp.account_members WHERE account_id = $1', [id]);
      await client.query(`UPDATE cdp.accounts SET status = 'archived', updated_at = now() WHERE id = $1`, [id]);
      await this.audit.record(client, { action: 'delete', record: { type: 'account', id, label: before.name }, before: { name: before.name, domain: before.domain, members: members.rowCount ?? 0 } });
    });
    return { ok: true };
  }

  async addMember(company: CompanyContext, id: string, body: unknown): Promise<AccountDetail> {
    const raw = objectWithOnly(body, ['contactId', 'role']);
    const role = (raw.role ?? 'unknown') as CommitteeRole;
    if (!isUuid(raw.contactId)) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
    if (!(COMMITTEE_ROLES as readonly string[]).includes(role)) throw ApiError.invalidFields([{ field: 'role', code: 'invalid_choice' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const account = await this.row(client, company, id, true);
      if (account.status !== 'active') throw ApiError.notFound();
      const contact = await this.visibleContact(client, company, raw.contactId as string);
      const elsewhere = (await client.query<{ name: string }>('SELECT a.name FROM cdp.account_members m JOIN cdp.accounts a ON a.id = m.account_id WHERE m.contact_id = $1', [contact.id])).rows[0];
      if (elsewhere) throw new ApiError(409, 'account_member_elsewhere', [{ field: 'contactId', code: 'account_member_elsewhere' }], {}, { accountName: elsewhere.name });
      await client.query(`INSERT INTO cdp.account_members (account_id, contact_id, role, linked_via, added_by_name) VALUES ($1, $2, $3, 'hand', $4)`, [id, contact.id, role, company.userName]);
      await this.audit.record(client, { action: 'create', record: { type: 'account_member', id: contact.id, label: `${account.name} · ${contact.display_name}` }, after: { accountId: id, role, email: contact.email ? maskEmail(contact.email) : null } });
      await this.rescore(client, id);
    });
    return this.get(company, id);
  }

  async updateMember(company: CompanyContext, id: string, contactId: string, body: unknown): Promise<AccountDetail> {
    const raw = objectWithOnly(body, ['role']);
    if (!(COMMITTEE_ROLES as readonly unknown[]).includes(raw.role)) throw ApiError.invalidFields([{ field: 'role', code: 'invalid_choice' }]);
    await this.database.inTenant(company.tenantId, async (client) => {
      const account = await this.row(client, company, id, true);
      const contact = await this.visibleContact(client, company, contactId);
      const before = (await client.query<{ role: string }>('SELECT role FROM cdp.account_members WHERE account_id = $1 AND contact_id = $2 FOR UPDATE', [id, contact.id])).rows[0];
      if (!before) throw ApiError.notFound();
      if (before.role === raw.role) return;
      await client.query('UPDATE cdp.account_members SET role = $3 WHERE account_id = $1 AND contact_id = $2', [id, contact.id, raw.role]);
      await this.audit.record(client, { action: 'update', record: { type: 'account_member', id: contact.id, label: `${account.name} · ${contact.display_name}` }, before: { role: before.role }, after: { role: raw.role } });
      await this.rescore(client, id);
    });
    return this.get(company, id);
  }

  async removeMember(company: CompanyContext, id: string, contactId: string): Promise<AccountDetail> {
    await this.database.inTenant(company.tenantId, async (client) => {
      const account = await this.row(client, company, id, true);
      const contact = await this.visibleContact(client, company, contactId);
      const gone = await client.query<{ role: string }>('DELETE FROM cdp.account_members WHERE account_id = $1 AND contact_id = $2 RETURNING role', [id, contact.id]);
      if (!gone.rowCount) throw ApiError.notFound();
      await this.audit.record(client, { action: 'delete', record: { type: 'account_member', id: contact.id, label: `${account.name} · ${contact.display_name}` }, before: { accountId: id, role: gone.rows[0]!.role } });
      await this.rescore(client, id);
    });
    return this.get(company, id);
  }

  private async visibleContact(client: pg.PoolClient, company: CompanyContext, contactId: string): Promise<{ id: string; display_name: string; email: string | null }> {
    if (!isUuid(contactId)) throw ApiError.notFound();
    const params: unknown[] = [contactId];
    const brand = company.brandIds === null ? 'TRUE' : (params.push(company.brandIds), `brand_ids && $${params.length}::uuid[]`);
    const { rows } = await client.query<{ id: string; display_name: string; email: string | null }>(
      `SELECT id, display_name, email FROM contacts.contacts WHERE id = $1 AND status = 'active' AND erased_at IS NULL AND ${brand}`,
      params,
    );
    if (!rows[0]) throw ApiError.invalidFields([{ field: 'contactId', code: 'invalid_choice' }]);
    return rows[0];
  }

  // ------------------------------------------------------------------ domains and the score

  /** Active contacts with this work email domain and no account join it (role unknown). */
  private async linkDomain(client: pg.PoolClient, accountId: string, domain: string, by: string | null): Promise<number> {
    const { rowCount } = await client.query(
      `INSERT INTO cdp.account_members (account_id, contact_id, role, linked_via, added_by_name)
       SELECT $1, c.id, 'unknown', 'domain', $3 FROM contacts.contacts c
        WHERE c.status = 'active' AND c.erased_at IS NULL AND c.email IS NOT NULL AND split_part(c.email, '@', 2) = $2
          AND NOT EXISTS (SELECT 1 FROM cdp.account_members m WHERE m.contact_id = c.id)
       ON CONFLICT DO NOTHING`,
      [accountId, domain, by],
    );
    return rowCount ?? 0;
  }

  /** A new or changed contact joins the account with their email's domain (if not in one already). */
  async linkByDomain(client: pg.PoolClient, contactId: string): Promise<string | null> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO cdp.account_members (account_id, contact_id, role, linked_via)
       SELECT a.id, c.id, 'unknown', 'domain' FROM contacts.contacts c JOIN cdp.accounts a ON a.domain = split_part(c.email, '@', 2) AND a.status = 'active'
        WHERE c.id = $1 AND c.status = 'active' AND c.email IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cdp.account_members m WHERE m.contact_id = c.id)
       ON CONFLICT DO NOTHING RETURNING account_id AS id`,
      [contactId],
    );
    return rows[0]?.id ?? null;
  }

  /** Recalculates one account's score from its members (in the caller's transaction). */
  async rescore(client: pg.PoolClient, accountId: string): Promise<number> {
    const { rows } = await client.query<{ contact_id: string; role: CommitteeRole; lead_score: number | null; events: number }>(
      `SELECT m.contact_id, m.role,
              (SELECT max(s.score) FROM scoring.scores s WHERE s.contact_id = m.contact_id) AS lead_score,
              (SELECT count(*)::int FROM contacts.events e WHERE e.contact_id = m.contact_id AND e.type = ANY($2::text[]) AND e.occurred_at >= now() - make_interval(days => $3)) AS events
         FROM cdp.account_members m JOIN contacts.contacts c ON c.id = m.contact_id WHERE m.account_id = $1 AND c.status = 'active'`,
      [accountId, ENGAGED_TYPES, ENGAGEMENT_DAYS],
    );
    const result = scoreAccount({
      leadScores: rows.flatMap((row) => (row.lead_score === null ? [] : [row.lead_score])),
      engagementEvents: rows.reduce((sum, row) => sum + row.events, 0),
      engagedPeople: rows.filter((row) => row.events > 0).length,
      roles: rows.map((row) => row.role),
    });
    await client.query('UPDATE cdp.accounts SET score = $2, score_reasons = $3, scored_at = now() WHERE id = $1', [accountId, result.score, JSON.stringify(result.reasons)]);
    return result.score;
  }

  async rescoreCompany(tenantId: string): Promise<number> {
    return this.database.inTenant(tenantId, async (client) => {
      const ids = (await client.query<{ id: string }>(`SELECT id FROM cdp.accounts WHERE status = 'active'`)).rows;
      for (const { id } of ids) await this.rescore(client, id);
      return ids.length;
    });
  }

  async rescoreEverywhere(): Promise<void> {
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT cdp.companies_with_accounts() AS id'))).rows);
    for (const { id } of rows) {
      try {
        await this.rescoreCompany(id);
      } catch (error) {
        this.logger.warn(`Account scoring failed for a company: ${(error as Error).message.split('\n')[0]}`);
      }
    }
  }
}

/** Short, non-personal parts of a timeline summary for the activity list. */
function pick(summary: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ['subject', 'page', 'event', 'form', 'order', 'screen']) if (typeof summary[key] === 'string') out[key] = summary[key];
  return out;
}
