// M29-05 the Data Hygiene agent (WD-427): finds possible duplicates (same email or phone), bad
// emails and phones, consents older than the company's stale-consent age with no activity since,
// and segment, list or campaign names that break the naming rule. Every finding is a PROPOSAL
// through a registered tool (data change: asks by default); nothing is deleted, cleared or merged:
//  - duplicates: a merge proposal opens the existing Duplicates review (a person merges; every merge
//    can be undone there);
//  - a mistyped email domain is fixed (undo puts the old address back);
//  - an email that is not an address goes on the suppression list (undo lifts it);
//  - a phone that is not a real number gets the tag "phone-to-check" (undo removes the tag);
//  - people whose consent is stale go on the static list "Ask for consent again" (undo takes them off);
//  - a name that breaks the naming rule is tidied (undo puts the old name back).
// Only counts go to the model (titles and reasons); contact ids stay in the tool inputs.
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { maskEmail } from '../ai/redaction.js';
import { ToolRegistry } from '../ai/tool-registry.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { DOMAIN_TYPOS, emailProblem, PHONE_CHECK_TAG, phoneInvalid, RECONSENT_LIST, STALE_MONTHS, tidyName } from './hygiene-rules.js';
import { type Candidate, AgentLoopService } from './loop.service.js';

const BATCH = 50;
const PHONE_SCAN = 2000;
const NAME_KINDS = ['segment', 'list', 'campaign'] as const;
type NameKind = (typeof NAME_KINDS)[number];

export type HygieneFindings = {
  duplicates: number;
  emailTypos: { id: string; from: string; to: string }[];
  badEmails: { id: string; email: string }[];
  badPhones: string[];
  staleConsents: string[];
  names: { kind: NameKind; id: string; from: string; to: string }[];
};

export type HygieneCounts = {
  duplicates: number;
  emailTypos: number;
  badEmails: number;
  badPhones: number;
  staleConsents: number;
  names: number;
};

export const countsOf = (found: HygieneFindings): HygieneCounts => ({
  duplicates: found.duplicates,
  emailTypos: found.emailTypos.length,
  badEmails: found.badEmails.length,
  badPhones: found.badPhones.length,
  staleConsents: found.staleConsents.length,
  names: found.names.length,
});

const idsSchema = {
  type: 'object' as const,
  properties: {
    contactIds: {
      type: 'array' as const,
      maxItems: BATCH,
      items: { type: 'string' as const, maxLength: 36 },
    },
  },
  required: ['contactIds'],
  additionalProperties: false,
};
const onlyUuids = (ids: string[]) => [...new Set(ids.filter(isUuid))];
const gone = () => new ApiError(409, 'hygiene_finding_gone');

/** The domain of an email address (after the last @). */
const domainOf = (email: string) => email.slice(email.lastIndexOf('@') + 1);

@Injectable()
export class HygieneAgentService implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    @Inject(AgentLoopService) private readonly loop: AgentLoopService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactsService) private readonly contacts: ContactsService,
  ) {}

  onModuleInit() {
    this.registry.register<Record<string, never>>({
      name: 'hygiene.counts',
      description: 'How many data hygiene findings the company has now, by kind (counts only).',
      agentScope: ['hygiene'],
      permission: 'contacts:view',
      kind: 'read',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      handler: async ({ company }) => countsOf(await this.findings(company)),
    });

    this.registry.register<{ pairs: number }>({
      name: 'hygiene.reviewDuplicates',
      description: 'Propose merging possible duplicate contacts: opens the Duplicates review, where a person merges each pair (a merge can be undone). Never merges by itself.',
      agentScope: ['hygiene'],
      permission: 'contacts:edit',
      kind: 'write',
      actionType: 'data_change',
      inputSchema: {
        type: 'object',
        properties: { pairs: { type: 'integer', minimum: 1, maximum: 100 } },
        required: ['pairs'],
        additionalProperties: false,
      },
      preview: (input) => ({
        wouldOpenReview: '/audience/duplicates',
        pairs: input.pairs,
      }),
      handler: async ({ company }) => {
        const pairs = (await this.duplicatePairs(company)).length;
        if (!pairs) throw gone();
        return { review: '/audience/duplicates', pairs, merged: 0 };
      },
    });

    this.registry.register<{ contactIds: string[] }>({
      name: 'hygiene.fixEmails',
      description: 'Fix mistyped email domains (gmial.com → gmail.com) on these contacts. Undo puts the old addresses back.',
      agentScope: ['hygiene'],
      permission: 'contacts:edit',
      kind: 'write',
      actionType: 'data_change',
      inputSchema: idsSchema,
      preview: (input) => ({ wouldFixEmails: input.contactIds.length }),
      handler: async ({ company }, input) =>
        this.database.inTenant(company.tenantId, async (client) => {
          const fixed: { id: string; fromDomain: string; toDomain: string }[] = [];
          for (const row of await this.contactRows(client, company, onlyUuids(input.contactIds))) {
            const problem = row.email ? emailProblem(row.email) : null;
            if (problem?.kind !== 'typo') continue;
            // Another active contact already has the right address: that is a duplicate, not a typo to fix here.
            const taken = await client.query(`SELECT 1 FROM contacts.contacts WHERE email = $1 AND status = 'active' AND id <> $2`, [problem.fixed, row.id]);
            if (taken.rowCount) continue;
            await client.query(`UPDATE contacts.contacts SET email = $2, updated_at = now(), updated_by = $3 WHERE id = $1`, [row.id, problem.fixed, company.userId]);
            await this.audit.record(client, {
              action: 'update',
              record: {
                type: 'contact',
                id: row.id,
                label: maskEmail(problem.fixed),
              },
              before: { email: maskEmail(row.email!) },
              after: {
                email: maskEmail(problem.fixed),
                by: 'data hygiene agent',
              },
            });
            // M29 fix: only the contact id and the two domains are kept (no address), on the step too.
            fixed.push({ id: row.id, fromDomain: domainOf(row.email!), toDomain: domainOf(problem.fixed) });
          }
          if (!fixed.length) throw gone();
          return { fixed: fixed.length, changes: fixed };
        }),
      undoData: (_input, output) => ({
        changes: (output as { changes: unknown }).changes,
      }),
      undo: async (context, data) => {
        let restored = 0;
        for (const change of (data as { changes: { id: string; fromDomain: string; toDomain: string }[] }).changes) {
          // The address is rebuilt from the contact's current one: put back only when it still has the fixed domain.
          const now = (await context.client!.query<{ email: string | null }>(`SELECT email FROM contacts.contacts WHERE id = $1`, [change.id])).rows[0]?.email;
          if (!now || domainOf(now) !== change.toDomain) continue;
          const to = now;
          const from = `${now.slice(0, now.lastIndexOf('@'))}@${change.fromDomain}`;
          const taken = await context.client!.query(`SELECT 1 FROM contacts.contacts WHERE email = $1 AND status = 'active' AND id <> $2`, [from, change.id]);
          if (taken.rowCount) continue;
          const { rowCount } = await context.client!.query(`UPDATE contacts.contacts SET email = $2, updated_at = now() WHERE id = $1 AND email = $3`, [change.id, from, to]);
          if (!rowCount) continue;
          restored += 1;
          await this.audit.record(context.client!, {
            action: 'update',
            record: {
              type: 'contact',
              id: change.id,
              label: maskEmail(from),
            },
            before: { email: maskEmail(to) },
            after: { email: maskEmail(from), undo: true },
          });
        }
        return { restored };
      },
    });

    this.registry.register<{ contactIds: string[] }>({
      name: 'hygiene.suppressEmails',
      description: 'Put email values that are not real addresses on the suppression list (no email goes to them). The contacts are not changed. Undo lifts the suppressions.',
      agentScope: ['hygiene'],
      permission: 'contacts:edit',
      kind: 'write',
      actionType: 'data_change',
      inputSchema: idsSchema,
      preview: (input) => ({ wouldSuppress: input.contactIds.length }),
      handler: async ({ company }, input) =>
        this.database.inTenant(company.tenantId, async (client) => {
          const ids: string[] = [];
          for (const row of await this.contactRows(client, company, onlyUuids(input.contactIds))) {
            if (!row.email || emailProblem(row.email)?.kind !== 'invalid') continue;
            const inserted = await client.query<{ id: string }>(
              `INSERT INTO email.suppressions (email, reason, source, note, created_by) VALUES ($1, 'manual', 'manual', 'Data hygiene agent: not a valid email address', $2)
               ON CONFLICT (tenant_id, email) WHERE lifted_at IS NULL DO NOTHING RETURNING id`,
              [row.email, company.userId],
            );
            const id = inserted.rows[0]?.id;
            if (!id) continue;
            await this.audit.record(client, {
              action: 'create',
              record: {
                type: 'email_suppression',
                id,
                label: maskEmail(row.email),
              },
              after: {
                reason: 'manual',
                source: 'manual',
                note: 'Data hygiene agent: not a valid email address',
              },
            });
            ids.push(id);
          }
          if (!ids.length) throw gone();
          return { suppressed: ids.length, suppressionIds: ids };
        }),
      undoData: (_input, output) => ({
        suppressionIds: (output as { suppressionIds: string[] }).suppressionIds,
      }),
      undo: async (context, data) => {
        const { rows } = await context.client!.query<{
          id: string;
          email: string;
        }>(
          `UPDATE email.suppressions SET lifted_at = now(), lifted_by = $2, lifted_by_name = $3, lift_reason = 'Undone: data hygiene agent step'
            WHERE id = ANY($1::uuid[]) AND lifted_at IS NULL RETURNING id, email`,
          [(data as { suppressionIds: string[] }).suppressionIds, context.company.userId, context.company.userName.slice(0, 200)],
        );
        for (const row of rows)
          await this.audit.record(context.client!, {
            action: 'update',
            record: {
              type: 'email_suppression',
              id: row.id,
              label: maskEmail(row.email),
            },
            after: { lifted: true, undo: true },
          });
        return { lifted: rows.length };
      },
    });

    this.registry.register<{ contactIds: string[] }>({
      name: 'hygiene.tagPhones',
      description: `Tag contacts whose phone or WhatsApp number is not a real number with "${PHONE_CHECK_TAG}" (nothing is cleared). Undo removes the tag.`,
      agentScope: ['hygiene'],
      permission: 'contacts:edit',
      kind: 'write',
      actionType: 'data_change',
      inputSchema: idsSchema,
      preview: (input) => ({
        wouldTag: input.contactIds.length,
        tag: PHONE_CHECK_TAG,
      }),
      handler: async ({ company }, input) =>
        this.database.inTenant(company.tenantId, async (client) => {
          const tagged: string[] = [];
          for (const row of await this.contactRows(client, company, onlyUuids(input.contactIds))) {
            const bad = [row.phone, row.whatsapp].some((phone) => phone && phoneInvalid(phone));
            if (!bad || row.tags.includes(PHONE_CHECK_TAG)) continue;
            await client.query(`UPDATE contacts.contacts SET tags = array_append(tags, $2), updated_at = now(), updated_by = $3 WHERE id = $1`, [row.id, PHONE_CHECK_TAG, company.userId]);
            await this.audit.record(client, {
              action: 'update',
              record: { type: 'contact', id: row.id, label: row.display_name },
              after: { tagAdded: PHONE_CHECK_TAG, by: 'data hygiene agent' },
            });
            tagged.push(row.id);
          }
          if (!tagged.length) throw gone();
          return { tagged: tagged.length, contactIds: tagged };
        }),
      undoData: (_input, output) => ({
        contactIds: (output as { contactIds: string[] }).contactIds,
      }),
      undo: async (context, data) => {
        const { rows } = await context.client!.query<{
          id: string;
          display_name: string;
        }>(`UPDATE contacts.contacts SET tags = array_remove(tags, $2), updated_at = now() WHERE id = ANY($1::uuid[]) AND $2 = ANY(tags) RETURNING id, display_name`, [
          (data as { contactIds: string[] }).contactIds,
          PHONE_CHECK_TAG,
        ]);
        for (const row of rows)
          await this.audit.record(context.client!, {
            action: 'update',
            record: { type: 'contact', id: row.id, label: row.display_name },
            after: { tagRemoved: PHONE_CHECK_TAG, undo: true },
          });
        return { untagged: rows.length };
      },
    });

    this.registry.register<{ contactIds: string[] }>({
      name: 'hygiene.askConsentAgain',
      description: `Add people whose consent is older than the company's stale-consent age (and who have done nothing since) to the list "${RECONSENT_LIST}", so the team can ask them again. Nothing is sent and no consent is changed. Undo takes them off the list.`,
      agentScope: ['hygiene'],
      permission: 'contacts:edit',
      kind: 'write',
      actionType: 'data_change',
      inputSchema: idsSchema,
      preview: (input) => ({
        wouldAddToList: RECONSENT_LIST,
        people: input.contactIds.length,
      }),
      handler: async ({ company }, input) =>
        this.database.inTenant(company.tenantId, async (client) => {
          const stale = new Set(await this.staleConsents(client, company, await this.staleMonths(client)));
          const ids = onlyUuids(input.contactIds).filter((id) => stale.has(id));
          if (!ids.length) throw gone();
          const listId = await this.reconsentList(client, company);
          const { rows } = await client.query<{ contact_id: string }>(
            `INSERT INTO segments.list_members (list_id, contact_id, added_by) SELECT $1, unnest($2::uuid[]), $3 ON CONFLICT DO NOTHING RETURNING contact_id`,
            [listId, ids, company.userId],
          );
          await client.query(`UPDATE segments.segments SET member_count = (SELECT count(*) FROM segments.list_members WHERE list_id = $1), updated_at = now() WHERE id = $1`, [listId]);
          await this.audit.record(client, {
            action: 'update',
            record: { type: 'contact_list', id: listId, label: RECONSENT_LIST },
            after: { membersAdded: rows.length, by: 'data hygiene agent' },
          });
          return {
            listId,
            added: rows.length,
            contactIds: rows.map((row) => row.contact_id),
            review: `/audience/lists/${listId}`,
          };
        }),
      undoData: (_input, output) => ({
        listId: (output as { listId: string }).listId,
        contactIds: (output as { contactIds: string[] }).contactIds,
      }),
      undo: async (context, data) => {
        const { listId, contactIds } = data as {
          listId: string;
          contactIds: string[];
        };
        const { rowCount } = await context.client!.query(`DELETE FROM segments.list_members WHERE list_id = $1 AND contact_id = ANY($2::uuid[])`, [listId, contactIds]);
        await context.client!.query(`UPDATE segments.segments SET member_count = (SELECT count(*) FROM segments.list_members WHERE list_id = $1), updated_at = now() WHERE id = $1`, [listId]);
        await this.audit.record(context.client!, {
          action: 'update',
          record: { type: 'contact_list', id: listId, label: RECONSENT_LIST },
          after: { membersRemoved: rowCount ?? 0, undo: true },
        });
        return { removed: rowCount ?? 0 };
      },
    });

    this.registry.register<{ kind: NameKind; id: string; name: string }>({
      name: 'hygiene.rename',
      description: 'Tidy a segment, list or campaign name that breaks the naming rule (spaces, all capitals, "copy" left over). Undo puts the old name back.',
      agentScope: ['hygiene'],
      permission: 'contacts:edit',
      kind: 'write',
      actionType: 'data_change',
      inputSchema: {
        type: 'object',
        properties: {
          kind: { enum: [...NAME_KINDS] },
          id: { type: 'string', maxLength: 36 },
          name: { type: 'string', maxLength: 120 },
        },
        required: ['kind', 'id', 'name'],
        additionalProperties: false,
      },
      preview: (input) => ({ wouldRename: input.kind, to: input.name }),
      handler: async ({ company }, input) => {
        if (!isUuid(input.id)) throw gone();
        if (!can(company, input.kind === 'campaign' ? 'campaigns:edit' : 'segments:edit')) throw ApiError.forbidden();
        return this.database.inTenant(company.tenantId, async (client) => {
          const row = (await this.nameRows(client, company, input.kind, input.id))[0];
          if (!row || tidyName(row.name) !== input.name) throw gone();
          if (await this.nameTaken(client, input.kind, input.name, row.id)) throw gone();
          await client.query(
            input.kind === 'campaign' ? `UPDATE campaigns.campaigns SET name = $2, updated_at = now() WHERE id = $1` : `UPDATE segments.segments SET name = $2, updated_at = now() WHERE id = $1`,
            [row.id, input.name],
          );
          await this.audit.record(client, {
            action: 'update',
            record: {
              type: recordType(input.kind),
              id: row.id,
              label: input.name,
            },
            before: { name: row.name },
            after: { name: input.name, by: 'data hygiene agent' },
          });
          return {
            kind: input.kind,
            id: row.id,
            from: row.name,
            to: input.name,
          };
        });
      },
      undoData: (_input, output) => output,
      undo: async (context, data) => {
        const change = data as {
          kind: NameKind;
          id: string;
          from: string;
          to: string;
        };
        const table = change.kind === 'campaign' ? 'campaigns.campaigns' : 'segments.segments';
        const { rowCount } = await context.client!.query(`UPDATE ${table} SET name = $2, updated_at = now() WHERE id = $1 AND name = $3`, [change.id, change.from, change.to]);
        if (!rowCount) throw new ApiError(409, 'agent_undo_changed');
        await this.audit.record(context.client!, {
          action: 'update',
          record: {
            type: recordType(change.kind),
            id: change.id,
            label: change.from,
          },
          before: { name: change.to },
          after: { name: change.from, undo: true },
        });
        return { restored: true };
      },
    });

    this.loop.register({
      agent: 'hygiene',
      max: 10,
      schedulable: true,
      fields: [],
      params: () => ({}),
      goal: () => 'Find data hygiene problems and propose fixes',
      candidates: async (company) => candidatesOf(await this.findings(company)),
      instructions: 'Every step is a proposal a person approves; never merge or delete. Propose the fixes for the most people first; only counts are given.',
    });
  }

  /** GET /v1/agents/hygiene: the counts now and the stale-consent age (agents:use). */
  async overview(company: CompanyContext) {
    const found = await this.findings(company);
    const months = await this.database.inTenant(company.tenantId, (client) => this.staleMonths(client));
    return {
      counts: countsOf(found),
      staleConsentMonths: months,
      limits: STALE_MONTHS,
      canConfigure: can(company, 'agents:configure'),
      canApply: can(company, 'contacts:edit'),
    };
  }

  /** PUT /v1/agents/hygiene/settings { staleConsentMonths } (agents:configure; audited). */
  async saveSettings(company: CompanyContext, body: unknown) {
    const input = objectWithOnly(body ?? {}, ['staleConsentMonths']);
    const months = input.staleConsentMonths;
    if (typeof months !== 'number' || !Number.isInteger(months) || months < STALE_MONTHS.min || months > STALE_MONTHS.max) {
      throw ApiError.invalidFields([{ field: 'staleConsentMonths', code: 'field_invalid' }]);
    }
    await this.database.inTenant(company.tenantId, async (client) => {
      const before = await this.staleMonths(client);
      await client.query(
        `INSERT INTO agents.settings (stale_consent_months) VALUES ($1) ON CONFLICT (tenant_id) DO UPDATE SET stale_consent_months = EXCLUDED.stale_consent_months, updated_at = now()`,
        [months],
      );
      await this.audit.record(client, {
        action: 'update',
        record: {
          type: 'hygiene_settings',
          id: company.tenantId,
          label: 'Data hygiene',
        },
        before: { staleConsentMonths: before },
        after: { staleConsentMonths: months },
      });
    });
    return this.overview(company);
  }

  /** Every finding now, for what the person may see (contact ids and values stay in code). */
  async findings(company: CompanyContext): Promise<HygieneFindings> {
    const duplicates = (await this.duplicatePairs(company)).length;
    return this.database.inTenant(company.tenantId, async (client) => {
      const params: unknown[] = [Object.keys(DOMAIN_TYPOS)];
      const scope = brandScope(company, params, 'c');
      const emails = await client.query<{ id: string; email: string }>(
        `SELECT c.id, c.email FROM contacts.contacts c
          WHERE c.status = 'active' AND c.erased_at IS NULL AND c.email IS NOT NULL AND ${scope}
            AND (c.email !~ '^[^[:space:]@]+@[^[:space:]@]+\\.[^[:space:]@]{2,}$' OR split_part(c.email, '@', 2) = ANY($1::text[]))
            AND NOT EXISTS (SELECT 1 FROM email.suppressions s WHERE s.email = c.email AND s.lifted_at IS NULL)
          ORDER BY c.created_at DESC LIMIT 500`,
        params,
      );
      const emailTypos: HygieneFindings['emailTypos'] = [];
      const badEmails: HygieneFindings['badEmails'] = [];
      for (const row of emails.rows) {
        const problem = emailProblem(row.email);
        if (problem?.kind === 'typo') emailTypos.push({ id: row.id, from: row.email, to: problem.fixed });
        else if (problem?.kind === 'invalid') badEmails.push({ id: row.id, email: row.email });
      }
      const phoneParams: unknown[] = [PHONE_CHECK_TAG];
      const phones = await client.query<{
        id: string;
        phone: string | null;
        whatsapp: string | null;
      }>(
        `SELECT c.id, c.phone, c.whatsapp FROM contacts.contacts c
          WHERE c.status = 'active' AND c.erased_at IS NULL AND (c.phone IS NOT NULL OR c.whatsapp IS NOT NULL) AND NOT ($1 = ANY(c.tags)) AND ${brandScope(company, phoneParams, 'c')}
          ORDER BY c.created_at DESC LIMIT ${PHONE_SCAN}`,
        phoneParams,
      );
      const badPhones = phones.rows.filter((row) => [row.phone, row.whatsapp].some((phone) => phone && phoneInvalid(phone))).map((row) => row.id);
      const staleConsents = await this.staleConsents(client, company, await this.staleMonths(client));
      const names: HygieneFindings['names'] = [];
      for (const kind of NAME_KINDS) {
        for (const row of await this.nameRows(client, company, kind)) {
          const to = tidyName(row.name);
          if (to && !(await this.nameTaken(client, kind, to, row.id))) names.push({ kind, id: row.id, from: row.name, to });
        }
      }
      return {
        duplicates,
        emailTypos,
        badEmails,
        badPhones,
        staleConsents,
        names,
      };
    });
  }

  private async duplicatePairs(company: CompanyContext) {
    return (await this.contacts.duplicates(company)).items.filter((pair) => pair.reason !== 'name_city');
  }

  private async staleMonths(client: pg.PoolClient): Promise<number> {
    const row = (await client.query<{ stale_consent_months: number }>(`SELECT stale_consent_months FROM agents.settings`)).rows[0];
    return row?.stale_consent_months ?? STALE_MONTHS.default;
  }

  /** People whose latest consent for a purpose was given more than `months` ago, with no activity since then, not yet on the list. */
  private async staleConsents(client: pg.PoolClient, company: CompanyContext, months: number): Promise<string[]> {
    const params: unknown[] = [months, RECONSENT_LIST];
    const scope = brandScope(company, params, 'c');
    const { rows } = await client.query<{ contact_id: string }>(
      `SELECT r.contact_id FROM (
          SELECT DISTINCT ON (contact_id, purpose) contact_id, purpose, status, occurred_at FROM contacts.consent_records ORDER BY contact_id, purpose, occurred_at DESC, seq DESC
        ) r JOIN contacts.contacts c ON c.id = r.contact_id
        WHERE r.status = 'given' AND r.occurred_at < now() - make_interval(months => $1) AND c.status = 'active' AND c.erased_at IS NULL AND ${scope}
          AND NOT EXISTS (SELECT 1 FROM contacts.events e WHERE e.contact_id = c.id AND e.occurred_at >= now() - make_interval(months => $1))
          AND NOT EXISTS (SELECT 1 FROM segments.list_members m JOIN segments.segments l ON l.id = m.list_id WHERE m.contact_id = c.id AND l.kind = 'list' AND l.status = 'active' AND l.name = $2)
        GROUP BY r.contact_id, c.created_at ORDER BY c.created_at DESC, r.contact_id LIMIT 500`,
      params,
    );
    return rows.map((row) => row.contact_id);
  }

  private async reconsentList(client: pg.PoolClient, company: CompanyContext): Promise<string> {
    const found = await client.query<{ id: string }>(`SELECT id FROM segments.segments WHERE kind = 'list' AND status = 'active' AND lower(name) = lower($1)`, [RECONSENT_LIST]);
    if (found.rows[0]) return found.rows[0].id;
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO segments.segments (kind, name, description, marketable_for, created_by, updated_by) VALUES ('list', $1, 'People whose consent is stale, added by the Data hygiene agent: ask them again before marketing to them.', '{}', $2, $2) RETURNING id`,
      [RECONSENT_LIST, company.userId],
    );
    await this.audit.record(client, {
      action: 'create',
      record: { type: 'contact_list', id: rows[0]!.id, label: RECONSENT_LIST },
      after: { kind: 'list', by: 'data hygiene agent' },
    });
    return rows[0]!.id;
  }

  private async contactRows(client: pg.PoolClient, company: CompanyContext, ids: string[]) {
    if (!ids.length) return [];
    const params: unknown[] = [ids];
    const scope = brandScope(company, params, 'c');
    const { rows } = await client.query<{
      id: string;
      display_name: string;
      email: string | null;
      phone: string | null;
      whatsapp: string | null;
      tags: string[];
    }>(
      `SELECT c.id, c.display_name, c.email, c.phone, c.whatsapp, c.tags FROM contacts.contacts c WHERE c.id = ANY($1::uuid[]) AND c.status = 'active' AND c.erased_at IS NULL AND ${scope} FOR UPDATE`,
      params,
    );
    return rows;
  }

  private async nameRows(client: pg.PoolClient, company: CompanyContext, kind: NameKind, id?: string) {
    const params: unknown[] = [];
    const brands = company.brandIds === null ? 'true' : (params.push(company.brandIds), `(t.brand_id IS NULL OR t.brand_id = ANY($${params.length}::uuid[]))`);
    const only = id ? (params.push(id), `AND t.id = $${params.length}`) : '';
    const sql =
      kind === 'campaign'
        ? `SELECT t.id, t.name FROM campaigns.campaigns t WHERE t.status <> 'archived' AND ${brands} ${only} ORDER BY t.created_at DESC LIMIT 200`
        : `SELECT t.id, t.name FROM segments.segments t WHERE t.kind = '${kind}' AND t.status = 'active' AND ${brands} ${only} ORDER BY t.created_at DESC LIMIT 200`;
    return (await client.query<{ id: string; name: string }>(sql, params)).rows;
  }

  private async nameTaken(client: pg.PoolClient, kind: NameKind, name: string, exceptId: string): Promise<boolean> {
    const { rowCount } =
      kind === 'campaign'
        ? await client.query(`SELECT 1 FROM campaigns.campaigns WHERE lower(name) = lower($1) AND id <> $2 AND status <> 'archived'`, [name, exceptId])
        : await client.query(`SELECT 1 FROM segments.segments WHERE kind = $3 AND lower(name) = lower($1) AND id <> $2 AND status = 'active'`, [name, exceptId, kind]);
    return Boolean(rowCount);
  }
}

const recordType = (kind: NameKind) => (kind === 'campaign' ? 'campaign' : kind === 'list' ? 'contact_list' : 'segment');

/** Agency members see only their brands' contacts. */
function brandScope(company: CompanyContext, params: unknown[], alias: string): string {
  if (company.brandIds === null) return 'true';
  params.push(company.brandIds);
  return `${alias}.brand_ids && $${params.length}::uuid[]`;
}

/** The proposals, counts only in what the model sees (pure). */
export function candidatesOf(found: HygieneFindings): Candidate[] {
  const counts = countsOf(found);
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  if (!total) return [];
  const list: Candidate[] = [
    {
      key: 'counts',
      tool: 'hygiene.counts',
      input: {},
      title: 'Count the findings',
      reason: `${total} findings in all, by kind.`,
    },
  ];
  if (counts.duplicates)
    list.push({
      key: 'duplicates',
      tool: 'hygiene.reviewDuplicates',
      input: { pairs: Math.min(counts.duplicates, 100) },
      title: 'Propose merging duplicates',
      reason: `${counts.duplicates} possible duplicate pairs (same email or phone): a person merges each in the Duplicates review, and a merge can be undone.`,
    });
  if (counts.emailTypos)
    list.push({
      key: 'fix-emails',
      tool: 'hygiene.fixEmails',
      input: {
        contactIds: found.emailTypos.slice(0, BATCH).map((row) => row.id),
      },
      title: 'Fix mistyped email domains',
      reason: `${Math.min(counts.emailTypos, BATCH)} emails with a mistyped domain can be fixed.`,
    });
  if (counts.badEmails)
    list.push({
      key: 'suppress-emails',
      tool: 'hygiene.suppressEmails',
      input: {
        contactIds: found.badEmails.slice(0, BATCH).map((row) => row.id),
      },
      title: 'Suppress emails that are not addresses',
      reason: `${Math.min(counts.badEmails, BATCH)} email values are not real addresses: suppress them so nothing is sent.`,
    });
  if (counts.badPhones)
    list.push({
      key: 'phones',
      tool: 'hygiene.tagPhones',
      input: { contactIds: found.badPhones.slice(0, BATCH) },
      title: 'Tag phones to check',
      reason: `${Math.min(counts.badPhones, BATCH)} phone numbers are not real numbers: tag them for a person to check.`,
    });
  if (counts.staleConsents)
    list.push({
      key: 'consent',
      tool: 'hygiene.askConsentAgain',
      input: { contactIds: found.staleConsents.slice(0, BATCH) },
      title: 'Ask for consent again',
      reason: `${Math.min(counts.staleConsents, BATCH)} people gave consent long ago and have done nothing since: list them to ask again.`,
    });
  found.names.slice(0, 4).forEach((row, index) => {
    list.push({
      key: `rename-${index + 1}`,
      tool: 'hygiene.rename',
      input: { kind: row.kind, id: row.id, name: row.to },
      title: `Tidy a ${row.kind} name`,
      reason: `1 ${row.kind} name breaks the naming rule.`,
    });
  });
  return list;
}
