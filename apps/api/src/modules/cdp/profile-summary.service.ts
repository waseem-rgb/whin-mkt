// M21-07: the AI profile summary on the contact page (AI chip). The facts come from the profile
// only, masked (names, emails and phone numbers replaced) whatever the company's redaction setting;
// without profiling consent only service facts are used. Every model sentence is checked against
// the facts; otherwise the code's own summary is shown. Cached per company, person and language
// until the profile changes (database triggers clear the cache). WD-256.
import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AgentsService } from '../ai/agents.service.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { Redactor } from '../ai/redaction.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { can, type CompanyContext } from '../identity/session-context.js';
import { ENGAGED_TYPES } from './account-rules.js';
import { checkSentences, codeSummary, nextStepOf, type ProfileFacts, SUMMARY_PURPOSES, type SummaryLanguage, type SummarySentence } from './profile-summary-text.js';

const LANGUAGE_NAMES: Record<SummaryLanguage, string> = { en: 'English', ar: 'Arabic', hi: 'Hindi' };
const SYSTEM =
  'You are the Audience agent of WHIN-MKT. Summarise one person for a marketer or salesperson in 3 to 5 short sentences: who they are (company, B2B account and role), ' +
  'what they are interested in (pages, events), how their engagement is trending, their consent and their lead / predicted scores, and end with the suggested next step given in the facts. ' +
  'Use only the facts given; never invent names, numbers, dates or contact details; leave out what the facts do not hold. ' +
  'Answer with one JSON object: {"sentences":[{"text":"...","sources":["who"|"account"|"service"|"consent"|"interests"|"engagement"|"scores"|"next_step"]}]} — the sources are the parts of the facts each sentence uses.';
/** Errors that mean "no model answer now": the code's summary is shown instead. */
const FALL_BACK = new Set(['ai_invalid_output', 'ai_unavailable', 'ai_off']);

export type ProfileSummary = {
  sentences: SummarySentence[];
  /** ai: the model's words (checked); code: the code's own summary. */
  madeBy: 'ai' | 'code';
  /** Only service facts were used (no profiling consent). */
  serviceOnly: boolean;
  language: SummaryLanguage;
  at: string;
  cached: boolean;
};

/** Fix round 1: the fingerprint of the facts a summary was made from (stored with it). */
export const factsHash = (facts: ProfileFacts): string => createHash('sha256').update(JSON.stringify(facts)).digest('hex');

type Row = { id: string; display_name: string; first_name: string | null; last_name: string | null; company_name: string | null; city: string | null; country: string | null; language: string; created_at: Date; brand_ids: string[] };

@Injectable()
export class ProfileSummaryService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
  ) {}

  private languageOf(value: unknown, fallback: string): SummaryLanguage {
    const pick = value ?? fallback;
    return pick === 'ar' || pick === 'hi' ? pick : 'en';
  }

  private allowed(company: CompanyContext): void {
    if (!can(company, 'contacts:view') || !can(company, 'agents:use')) throw ApiError.forbidden();
  }

  private async contact(client: pg.PoolClient, company: CompanyContext, id: string, lock = false): Promise<Row> {
    if (!isUuid(id)) throw ApiError.notFound();
    const params: unknown[] = [id];
    let scope = 'TRUE';
    if (company.brandIds !== null) {
      params.push(company.brandIds);
      scope = 'c.brand_ids && $2::uuid[]';
    }
    const { rows } = await client.query<Row>(
      `SELECT c.id, c.display_name, c.first_name, c.last_name, c.company_name, c.city, c.country, c.language, c.created_at, c.brand_ids
         FROM contacts.contacts c WHERE c.id = $1 AND c.status = 'active' AND c.erased_at IS NULL AND ${scope}${lock ? ' FOR SHARE' : ''}`,
      params,
    );
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  /** The masked facts of one person (now: for tests). */
  async facts(client: pg.PoolClient, row: Row, now = new Date()): Promise<{ facts: ProfileFacts; names: string[] }> {
    const names = [row.display_name, row.first_name, row.last_name].filter((name): name is string => !!name);
    const redactor = new Redactor(names);
    const clean = (text: string | null) => (text ? redactor.redact(text).slice(0, 120) : null);
    const consentRows = await client.query<{ purpose: string; status: string }>(
      `SELECT DISTINCT ON (purpose) purpose, status FROM contacts.consent_records WHERE contact_id = $1 ORDER BY purpose, occurred_at DESC, seq DESC`,
      [row.id],
    );
    const consent = Object.fromEntries(SUMMARY_PURPOSES.map((purpose) => [purpose, consentRows.rows.find((item) => item.purpose === purpose)?.status ?? 'none'])) as ProfileFacts['consent'];
    const profiling = consent.profiling === 'given';
    const account = (
      await client.query<{ name: string; role: string; score: number }>(
        `SELECT a.name, m.role, a.score FROM cdp.account_members m JOIN cdp.accounts a ON a.id = m.account_id WHERE m.contact_id = $1 AND a.status = 'active'`,
        [row.id],
      )
    ).rows[0];
    const service = (
      await client.query<{ purchases: number; last_purchase: string | null; forms: number; registrations: number }>(
        `SELECT count(*) FILTER (WHERE type = 'purchase')::int AS purchases,
                to_char(max(occurred_at) FILTER (WHERE type = 'purchase'), 'YYYY-MM-DD') AS last_purchase,
                count(*) FILTER (WHERE type = 'form_submitted')::int AS forms,
                count(*) FILTER (WHERE type = 'event_registered')::int AS registrations
           FROM contacts.events WHERE contact_id = $1`,
        [row.id],
      )
    ).rows[0]!;
    const base: Omit<ProfileFacts, 'nextStep'> = {
      profiling,
      who: { company: clean(row.company_name), city: row.city, country: row.country, language: row.language, customerSince: row.created_at.toISOString().slice(0, 7) },
      account: account ? { name: clean(account.name)!, role: account.role, score: account.score } : null,
      service: { purchases: service.purchases, lastPurchase: service.last_purchase, formsSent: service.forms, eventRegistrations: service.registrations },
      consent,
    };
    if (profiling) {
      // Interests: the pages (without query) and website / app events of the last 90 days, most frequent first.
      const pages = await client.query<{ page: string }>(
        `SELECT lower(split_part(split_part(summary ->> 'page', '?', 1), '#', 1)) AS page FROM contacts.events
          WHERE contact_id = $1 AND type IN ('page_view', 'page_visit') AND summary ? 'page' AND occurred_at > $2::timestamptz - interval '90 days'
          GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 5`,
        [row.id, now],
      );
      const events = await client.query<{ name: string }>(
        `SELECT summary ->> 'event' AS name FROM contacts.events
          WHERE contact_id = $1 AND type = 'site_event' AND summary ? 'event' AND occurred_at > $2::timestamptz - interval '90 days'
          GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 5`,
        [row.id, now],
      );
      const activity = (
        await client.query<{ last: number; previous: number }>(
          `SELECT count(*) FILTER (WHERE occurred_at > $3::timestamptz - interval '30 days')::int AS last,
                  count(*) FILTER (WHERE occurred_at <= $3::timestamptz - interval '30 days')::int AS previous
             FROM contacts.events WHERE contact_id = $1 AND type = ANY($2::text[]) AND occurred_at > $3::timestamptz - interval '60 days' AND occurred_at <= $3::timestamptz`,
          [row.id, ENGAGED_TYPES, now],
        )
      ).rows[0]!;
      const lead = (await client.query<{ score: number | null }>('SELECT max(score) AS score FROM scoring.scores WHERE contact_id = $1', [row.id])).rows[0]!.score;
      const predicted = await client.query<{ kind: 'conversion' | 'churn'; score: number; band: string }>(
        'SELECT kind, score, band FROM predict.scores WHERE contact_id = $1',
        [row.id],
      );
      const of = (kind: 'conversion' | 'churn') => {
        const found = predicted.rows.find((item) => item.kind === kind);
        return found ? { score: found.score, band: found.band } : null;
      };
      const trend = activity.last > activity.previous * 1.2 ? 'up' : activity.last < activity.previous * 0.8 ? 'down' : 'steady';
      base.interests = { pages: pages.rows.map((item) => clean(item.page)!).filter(Boolean), events: events.rows.map((item) => clean(item.name)!).filter(Boolean) };
      base.engagement = { last30Days: activity.last, previous30Days: activity.previous, trend };
      base.scores = { lead, conversion: of('conversion'), churn: of('churn') };
    }
    return { facts: { ...base, nextStep: nextStepOf(base) }, names };
  }

  private view(row: { sentences: SummarySentence[]; made_by: 'ai' | 'code'; service_only: boolean; language: SummaryLanguage; created_at: Date }, cached: boolean): ProfileSummary {
    return { sentences: row.sentences, madeBy: row.made_by, serviceOnly: row.service_only, language: row.language, at: row.created_at.toISOString(), cached };
  }

  /**
   * The stored summary, only when it was made from the person's facts as they are now (fix round 1:
   * a change the cache-clearing triggers raced with never leaves an old summary in view).
   */
  private async stored(client: pg.PoolClient, row: Row, language: SummaryLanguage, hash: string): Promise<ProfileSummary | null> {
    const { rows } = await client.query(`SELECT sentences, made_by, service_only, language, created_at, facts_hash FROM cdp.profile_summaries WHERE contact_id = $1 AND language = $2`, [row.id, language]);
    return rows[0] && rows[0].facts_hash === hash ? this.view(rows[0], true) : null;
  }

  /** GET /v1/contacts/{id}/ai-summary?language=: the cached summary, or null (no model call). */
  async cached(company: CompanyContext, id: string, languageParam: unknown, userLanguage: string, now = new Date()): Promise<{ summary: ProfileSummary | null }> {
    this.allowed(company);
    const language = this.languageOf(languageParam, userLanguage);
    return this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.contact(client, company, id);
      const { facts } = await this.facts(client, row, now);
      return { summary: await this.stored(client, row, language, factsHash(facts)) };
    });
  }

  /** POST /v1/contacts/{id}/ai-summary { language?, refresh? }: the cached summary, or a new one. */
  async summary(company: CompanyContext, id: string, body: unknown, userLanguage: string, now = new Date()): Promise<ProfileSummary> {
    this.allowed(company);
    const input = objectWithOnly(body ?? {}, ['language', 'refresh']);
    if (input.refresh !== undefined && typeof input.refresh !== 'boolean') throw ApiError.invalidFields([{ field: 'refresh', code: 'field_invalid' }]);
    const language = this.languageOf(input.language, userLanguage);
    const prepared = await this.database.inTenant(company.tenantId, async (client) => {
      const row = await this.contact(client, company, id);
      const made = await this.facts(client, row, now);
      const hash = factsHash(made.facts);
      if (input.refresh !== true) {
        const cached = await this.stored(client, row, language, hash);
        if (cached) return { cached, ...made, hash };
      }
      return { cached: null, ...made, hash };
    });
    if (prepared.cached) return prepared.cached;
    const { facts, names, hash } = prepared;
    // Rate limit (per person using it), agent on / off: refused before any model call.
    await this.agents.ensureFeature(company, 'audience', 'contacts.summary');
    let sentences = codeSummary(facts, language);
    let madeBy: 'ai' | 'code' = 'code';
    try {
      const answer = await this.gateway.complete({
        tenantId: company.tenantId,
        agent: 'audience',
        purpose: 'summarise.contact',
        system: `${SYSTEM}\nWrite in ${LANGUAGE_NAMES[language]} (${language}).`,
        messages: [{ role: 'user', content: 'Summarise this person.' }],
        data: [{ label: 'profile_facts', text: JSON.stringify(facts) }],
        knownNames: names,
        json: true,
        validate: (value: unknown) => Array.isArray((value as { sentences?: unknown } | null)?.sentences),
        maxTokens: 600,
        meta: { facts, language },
      });
      const checked = checkSentences(answer.json, facts);
      if (checked) {
        sentences = checked;
        madeBy = 'ai';
      }
    } catch (error) {
      // Budget, data region: refused as for every AI call. No usable answer: the code's summary.
      if (!(error instanceof ApiError) || !FALL_BACK.has(error.code)) throw error;
    }
    return this.database.inTenant(company.tenantId, async (client) => {
      // Fix round 1: the facts are read again (locking the person); when they changed while the model
      // was answering, the old answer is neither stored nor shown: the code's summary of the facts
      // as they are now is shown instead (not stored, so the next request asks the model again).
      const row = await this.contact(client, company, id, true);
      const current = (await this.facts(client, row, now)).facts;
      if (factsHash(current) !== hash) {
        const fresh: ProfileSummary = { sentences: codeSummary(current, language), madeBy: 'code', serviceOnly: !current.profiling, language, at: new Date().toISOString(), cached: false };
        return fresh;
      }
      const { rows } = await client.query(
        `INSERT INTO cdp.profile_summaries (contact_id, language, sentences, made_by, service_only, facts_hash) VALUES ($1, $2, $3::jsonb, $4, $5, $6)
         ON CONFLICT (tenant_id, contact_id, language) DO UPDATE SET sentences = $3::jsonb, made_by = $4, service_only = $5, facts_hash = $6, created_at = now()
         RETURNING sentences, made_by, service_only, language, created_at`,
        [id, language, JSON.stringify(sentences), madeBy, !facts.profiling, hash],
      );
      return this.view(rows[0], false);
    });
  }
}
