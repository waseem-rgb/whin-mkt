// M07-08: the Compliance guard. ONE entry point every channel calls (email's sending gate, the
// WhatsApp / SMS sender, later broadcasts and journeys), at schedule time (a summary over the
// audience) and again for every message at send time:
//   check(send context, recipient) → { decision: allow | warn | block, reasons[] }
// Each reason has a code, the rule it comes from and its sentence in English, Arabic and Hindi.
// Checks (WD-41): consent per channel and purpose, quiet hours / promotional window, sender rules
// (India DLT entity / header / template ids; UAE AD- sender ≤ 11 characters, local entity), the
// template (approved; India: the registered DLT template id; WhatsApp: an approved template of the
// right category), opt-out text, and the DND / DNCR registry scrub. The country rules come only from
// the country pack (rules engine); the guard adds the recipient and template checks and the scrub.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import type { Language } from '../../errors/messages.js';
import { GovernorService } from '../channels/governor.service.js';
import { isMarketing } from '../channels/governor-rules.js';
import { PURPOSE_OF_CHANNEL } from '../contacts/consent.service.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import type { Category, Channel, ConsentStatus, LoadedPack, Send } from '../country-packs/pack-types.js';
import { DND_REGISTRY, type DndRegistry, dndStatusOf } from './dnd-registry.js';
import { matchesDlt } from './dlt-match.js';
import { type TemplateCategory, templateCategoryFits } from './template-category.js';
import { type GuardCode, guardTexts } from './guard-messages.js';
import { inHoldout } from '../experiments/holdout-rules.js';

export type GuardDecision = 'allow' | 'warn' | 'block';
export type GuardStage = 'schedule' | 'send' | 'check';

/** A template the send uses (M07-02 fills these from the template library; today the caller does). */
export type GuardTemplate = {
  id?: string | null;
  status: 'approved' | 'pending' | 'rejected' | 'draft' | 'paused';
  /** India SMS: the DLT template id the template was registered with. */
  dltTemplateId?: string | null;
  /** WhatsApp: the category Meta approved the template in. */
  whatsappCategory?: Category | null;
  language?: string | null;
  hasOptOutButton?: boolean;
  /** M07-05, India SMS: the wording registered at DLT ({#var#} placeholders); the text must match it. */
  dltText?: string | null;
  /**
   * M07 fix round 1 (MF-1): the template's own category from the template library (promotional,
   * transactional, service). The send's category must be one this template may go as
   * (templateCategoryFits); otherwise the guard blocks (template_category_mismatch).
   */
  category?: TemplateCategory | null;
};

export type GuardContext = {
  channel: Channel;
  category: Category;
  stage: GuardStage;
  /** When it will go out. Missing: now. */
  scheduledAt?: string;
  sender?: Send['sender'];
  template?: GuardTemplate | null;
  content?: { text?: string; language?: string };
  /** M07-06: what the brand's set-up says about the sending company (UAE: a verified local entity). */
  company?: { hasLocalEntity?: boolean };
  /** M27-05: the brand the message goes out for (its holdout applies too); missing: only the company-wide one. */
  brandId?: string | null;
};

/** A contact (preferred: consent is read from the ledger), or a bare number / address. */
export type GuardRecipient = {
  contactId?: string | null;
  phone?: string | null;
  email?: string | null;
  country?: string | null;
  timeZone?: string | null;
  /** M20-11: the message's own reference for the Send Governor (stage "send"); missing: one is made. */
  governorRef?: string | null;
  /** M20-11: the same key to the same person within the dedup window goes once. */
  dedupKey?: string | null;
  /** M20-12: a fallback of a message already admitted (the same touch: not counted again). */
  governorSameTouch?: boolean;
};

export type GuardReason = {
  code: string;
  rule: string;
  outcome: 'warn' | 'block';
  params: Record<string, string | number>;
  text: Record<Language, string>;
  /** The sentence in the caller's language. */
  message: string;
};

export type GuardResult = {
  decision: GuardDecision;
  reasons: GuardReason[];
  /** The country pack used (the recipient's country, else the company's). */
  pack: string;
  stage: GuardStage;
  /** When the message is checked for (the send time). */
  at: string;
  checkedAt: string;
  /** The number or address the message would go to. */
  address: string | null;
  dnd: { registry: string; status: 'registered' | 'not_registered' | 'not_checked' } | null;
  /** M20-11: the Send Governor's verdict (stage send / check, contacts only); ref: admitted under it (release on failure). */
  governor?: { decision: 'allow' | 'defer' | 'block'; code: string | null; ref: string | null };
};

/** What is stored with a send / a message (no sentences: they are rebuilt from the codes). */
export type StoredGuardResult = Pick<GuardResult, 'decision' | 'pack' | 'stage' | 'at' | 'checkedAt' | 'dnd' | 'governor'> & {
  reasons: Array<Pick<GuardReason, 'code' | 'rule' | 'outcome' | 'params'>>;
};

export type GuardSummary = {
  stage: GuardStage;
  checkedAt: string;
  total: number;
  allow: number;
  warn: number;
  block: number;
  /** Every reason code met, how often, with one example sentence in each language. */
  reasons: Array<{ code: string; outcome: 'warn' | 'block'; count: number; text: Record<Language, string> }>;
};

type ContactFacts = {
  id: string;
  active: boolean;
  country: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  timeZone: string | null;
  consents: { purpose: string; status: ConsentStatus }[];
};

const RANK: Record<GuardDecision, number> = { allow: 0, warn: 1, block: 2 };
const CHUNK = 5000;

@Injectable()
export class ComplianceGuardService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(DND_REGISTRY) private readonly dnd: DndRegistry,
    @Inject(GovernorService) private readonly governor: GovernorService,
  ) {}

  /** The guard for one recipient. */
  async check(tenantId: string, context: GuardContext, recipient: GuardRecipient, language: Language = 'en', now = new Date()): Promise<GuardResult> {
    return (await this.checkMany(tenantId, context, [recipient], language, now))[0]!;
  }

  /** The guard for many recipients at once (the consent ledger and the registry are read in bulk). */
  async checkMany(tenantId: string, context: GuardContext, recipients: readonly GuardRecipient[], language: Language = 'en', now = new Date()): Promise<GuardResult[]> {
    const ids = [...new Set(recipients.map((recipient) => recipient.contactId).filter((id): id is string => typeof id === 'string'))];
    const { company, contacts, holdouts } = await this.database.inTenant(tenantId, async (client) => ({
      company: (await client.query<{ country: string; jurisdiction: string | null; time_zone: string }>(`SELECT country, jurisdiction, time_zone FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]!,
      contacts: await this.contactFacts(client, ids, context.channel),
      // M27-05 (WD-387): the holdouts that are on — company-wide, and the message's brand's. Every
      // marketing category is held out (promotional, WhatsApp marketing, India service-explicit SMS).
      holdouts:
        isMarketing(context.category) && ids.length
          ? (await client.query<{ id: string; share: number }>(`SELECT id, share::float8 AS share FROM experiments.holdouts WHERE enabled AND (brand_id IS NULL OR brand_id = $1::uuid)`, [context.brandId ?? null])).rows
          : [],
    }));

    // Who each message goes to, under which pack.
    const prepared = recipients.map((recipient) => {
      const contact = recipient.contactId ? contacts.get(recipient.contactId) : undefined;
      const address = this.addressOf(context.channel, recipient, contact);
      const country = (contact?.country ?? recipient.country ?? (address && context.channel !== 'email' ? phoneCountry(address) : null) ?? company.country).toUpperCase();
      const pack = this.packOf(country, company.country);
      return { recipient, contact, address, country, pack };
    });

    // The DND / DNCR scrub, once per registry, only where a pack rule needs it.
    const registryOf = (pack: LoadedPack) => dndRegistryFor(pack, context.channel, context.category);
    const wanted = new Map<string, Set<string>>();
    for (const item of prepared) {
      const registry = registryOf(item.pack);
      if (registry && item.address) (wanted.get(registry) ?? wanted.set(registry, new Set()).get(registry)!).add(item.address);
    }
    const answers = new Map<string, Map<string, { registered: boolean; checkedAt: Date }>>();
    for (const [registry, phones] of wanted) {
      try {
        answers.set(registry, await this.dnd.lookup(registry, [...phones], now));
      } catch {
        // Registry not reachable: every number counts as "not checked" (the pack decides: both block).
        answers.set(registry, new Map());
      }
    }

    const checkedAt = now.toISOString();
    const results: GuardResult[] = prepared.map(({ recipient, contact, address, country, pack }) => {
      const reasons: GuardReason[] = [];
      const own = (code: GuardCode, rule: string, params: Record<string, string | number> = {}) => {
        const text = guardTexts(code, params);
        reasons.push({ code, rule, outcome: 'block', params, text, message: text[language] });
      };
      if (recipient.contactId && (!contact || !contact.active)) own('recipient_inactive', 'guard.recipient');
      if (!address) own('recipient_address_missing', 'guard.recipient', { channel: context.channel });
      // M27-05: people in a holdout get no marketing messages (service and transactional ones still go).
      if (recipient.contactId && holdouts.some((holdout) => inHoldout(holdout.id, recipient.contactId!, holdout.share))) own('holdout', 'guard.holdout');

      const sender: NonNullable<Send['sender']> = { ...(context.sender ?? {}) };
      const template = context.template ?? null;
      if (template) {
        if (template.status !== 'approved') own('template_not_approved', 'guard.template', { status: template.status });
        // MF-1: the category is the template's, never the caller's choice (DND, window, sender, opt-out follow it).
        if (template.category && !templateCategoryFits(context.channel, template.category, context.category)) {
          own('template_category_mismatch', 'guard.template', { templateCategory: template.category, category: context.category });
        }
        // CW-9 (WD-43): a template Meta files as marketing must carry the opt-out button, also when Meta re-filed it later.
        if (context.channel === 'whatsapp' && template.whatsappCategory === 'marketing' && template.hasOptOutButton === false) own('whatsapp_opt_out_button_required', 'guard.template');
        if (context.channel === 'sms' && template.dltTemplateId) {
          if (!sender.dltTemplateId) sender.dltTemplateId = template.dltTemplateId;
          else if (sender.dltTemplateId !== template.dltTemplateId) own('dlt_template_mismatch', 'guard.template', { sent: sender.dltTemplateId, registered: template.dltTemplateId });
        }
        // M07-05: the message must be the registered DLT wording, variables filled in.
        if (context.channel === 'sms' && template.dltText && context.content?.text !== undefined && !matchesDlt(context.content.text, template.dltText)) {
          own('dlt_text_mismatch', 'guard.template');
        }
        if (context.channel === 'whatsapp') {
          if (!sender.whatsappTemplateId && template.id) sender.whatsappTemplateId = template.id;
          if (!sender.whatsappTemplateCategory && template.whatsappCategory) sender.whatsappTemplateCategory = template.whatsappCategory;
          if (!sender.whatsappTemplateLanguage && template.language) sender.whatsappTemplateLanguage = template.language;
          if (sender.hasOptOutButton === undefined && template.hasOptOutButton !== undefined) sender.hasOptOutButton = template.hasOptOutButton;
        }
      }

      const registry = registryOf(pack);
      const dndRegistered = registry && address ? dndStatusOf(answers.get(registry)?.get(address), now) : undefined;
      const send: Send = {
        channel: context.channel,
        category: context.category,
        ...(context.scheduledAt ? { scheduledAt: context.scheduledAt } : {}),
        recipient: {
          country,
          // M20-11: the person's own time zone first (on the contact), else the one the caller knows.
          ...((contact?.timeZone ?? recipient.timeZone) ? { timeZone: (contact?.timeZone ?? recipient.timeZone)! } : {}),
          consents: contact?.consents ?? [],
          ...(dndRegistered !== undefined ? { dndRegistered } : {}),
        },
        sender,
        ...(context.content ? { content: context.content } : {}),
        company: {
          country: company.country,
          ...(company.jurisdiction ? { jurisdiction: company.jurisdiction } : {}),
          ...(context.company?.hasLocalEntity !== undefined ? { hasLocalEntity: context.company.hasLocalEntity } : {}),
        },
      };
      const result = this.packs.checkAllLanguages(pack, send, now);
      for (const reason of result.reasons) reasons.push({ code: reason.code, rule: reason.rule, outcome: reason.outcome, params: reason.params, text: reason.text, message: reason.text[language] });
      const decision = reasons.reduce<GuardDecision>((worst, reason) => (RANK[reason.outcome] > RANK[worst] ? reason.outcome : worst), 'allow');
      return {
        decision,
        reasons,
        pack: pack.code,
        stage: context.stage,
        at: result.at,
        checkedAt,
        address,
        dnd: registry ? { registry, status: dndRegistered === true ? 'registered' : dndRegistered === false ? 'not_registered' : 'not_checked' } : null,
      };
    });
    if (context.stage === 'send' || context.stage === 'check') await this.governed(tenantId, context, prepared, results, company.time_zone, language, now);
    return results;
  }

  /**
   * M20-11: the Send Governor for every active contact the guard did not block. At send time the
   * message is admitted (counted under the caps; the caller releases it if the provider fails);
   * at check time it is only looked at. Its refusals join the guard's reasons as blocks; quiet hours
   * carry nextAllowedAt like the pack's promotional window, so senders that wait for the window wait.
   */
  private async governed(
    tenantId: string,
    context: GuardContext,
    prepared: ReadonlyArray<{ recipient: GuardRecipient; contact: ContactFacts | undefined; pack: LoadedPack }>,
    results: GuardResult[],
    companyZone: string,
    language: Language,
    now: Date,
  ): Promise<void> {
    const asked = prepared.flatMap((item, index) => (item.contact?.active && results[index]!.decision !== 'block' ? [{ ...item, index }] : []));
    if (!asked.length) return;
    const at = context.scheduledAt ? new Date(context.scheduledAt) : now;
    const items = asked.map(({ recipient, contact, pack }) => ({
      contactId: contact!.id,
      ref: context.stage === 'send' ? (recipient.governorRef ?? `auto:${randomUUID()}`) : null,
      timeZone: contact!.timeZone ?? recipient.timeZone ?? pack.timeZone ?? companyZone,
      dedupKey: recipient.dedupKey ?? null,
      sameTouch: recipient.governorSameTouch === true,
    }));
    const verdicts = await this.governor.admit(tenantId, context.channel, context.category, items, at.getTime() > now.getTime() ? at : now);
    for (const [position, { index }] of asked.entries()) {
      const verdict = verdicts[position]!;
      const result = results[index]!;
      result.governor = { decision: verdict.decision, code: verdict.code, ref: verdict.decision === 'allow' ? items[position]!.ref : null };
      if (verdict.decision === 'allow' || !verdict.code) continue;
      const text = guardTexts(verdict.code, verdict.params);
      result.reasons.push({ code: verdict.code, rule: 'governor', outcome: 'block', params: verdict.params, text, message: text[language] });
      result.decision = 'block';
    }
  }

  /** At schedule time: the guard over the whole audience, summed up (the results come back too). */
  async checkAudience(tenantId: string, context: GuardContext, recipients: readonly GuardRecipient[], language: Language = 'en', now = new Date()): Promise<{ summary: GuardSummary; results: GuardResult[] }> {
    const results: GuardResult[] = [];
    for (let index = 0; index < recipients.length; index += CHUNK) results.push(...(await this.checkMany(tenantId, context, recipients.slice(index, index + CHUNK), language, now)));
    return { summary: summarise(context.stage, results, now), results };
  }

  private packOf(country: string, companyCountry: string): LoadedPack {
    try {
      return this.packs.get(country);
    } catch {
      return this.packs.get(companyCountry);
    }
  }

  private addressOf(channel: Channel, recipient: GuardRecipient, contact: ContactFacts | undefined): string | null {
    if (channel === 'email') return contact?.email ?? recipient.email?.toLowerCase() ?? null;
    if (channel === 'push' || channel === 'inapp') return contact?.id ?? null;
    // M20-10: postal mail goes to the contact's address (checked complete by the mail service).
    if (channel === 'mail') return contact?.id ?? null;
    if (channel === 'whatsapp') return contact ? (contact.whatsapp ?? contact.phone) : (recipient.phone ?? null);
    return contact ? contact.phone : (recipient.phone ?? null);
  }

  /** Country, addresses, whether still active, and current consent (plus "marketing" = this channel's purpose). */
  private async contactFacts(client: pg.PoolClient, ids: string[], channel: Channel): Promise<Map<string, ContactFacts>> {
    const out = new Map<string, ContactFacts>();
    if (!ids.length) return out;
    const { rows } = await client.query<{ id: string; status: string; erased_at: Date | null; merged_into: string | null; country: string | null; email: string | null; phone: string | null; whatsapp: string | null; time_zone: string | null }>(
      'SELECT id, status, erased_at, merged_into, country, email, phone, whatsapp, time_zone FROM contacts.contacts WHERE id = ANY($1::uuid[])',
      [ids],
    );
    for (const row of rows) {
      out.set(row.id, { id: row.id, active: row.status === 'active' && !row.erased_at && !row.merged_into, country: row.country, email: row.email, phone: row.phone, whatsapp: row.whatsapp, timeZone: row.time_zone, consents: [] });
    }
    const consents = await client.query<{ contact_id: string; purpose: string; status: ConsentStatus }>(
      'SELECT contact_id, purpose, status FROM contacts.consent_current WHERE contact_id = ANY($1::uuid[]) ORDER BY contact_id, purpose',
      [ids],
    );
    for (const row of consents.rows) out.get(row.contact_id)?.consents.push({ purpose: row.purpose, status: row.status });
    // The packs' consent rules ask for "marketing": that is the purpose of the channel used.
    const purpose = PURPOSE_OF_CHANNEL[channel];
    for (const facts of out.values()) {
      const forChannel = purpose && facts.consents.find((consent) => consent.purpose === purpose);
      if (forChannel) facts.consents.push({ purpose: 'marketing', status: forChannel.status });
    }
    return out;
  }
}

/** The registry a pack's DND rule scrubs against for this channel and category (or none). */
export function dndRegistryFor(pack: LoadedPack, channel: Channel, category: Category): string | null {
  const rule = pack.rules.find(
    (entry) => entry.type === 'dnd-registry' && (!entry.when?.channels || entry.when.channels.includes(channel)) && (!entry.when?.categories || entry.when.categories.includes(category)),
  );
  return rule ? ((rule.params as { registry?: string }).registry ?? null) : null;
}

function phoneCountry(phone: string): string | null {
  return parsePhoneNumberFromString(phone)?.country ?? null;
}

export function summarise(stage: GuardStage, results: readonly GuardResult[], now: Date): GuardSummary {
  const reasons = new Map<string, GuardSummary['reasons'][number]>();
  const summary: GuardSummary = { stage, checkedAt: now.toISOString(), total: results.length, allow: 0, warn: 0, block: 0, reasons: [] };
  for (const result of results) {
    summary[result.decision] += 1;
    for (const reason of result.reasons) {
      const key = `${reason.outcome}:${reason.code}`;
      const entry = reasons.get(key);
      if (entry) entry.count += 1;
      else reasons.set(key, { code: reason.code, outcome: reason.outcome, count: 1, text: reason.text });
    }
  }
  summary.reasons = [...reasons.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  return summary;
}

/** The compact form kept with a send or a message. */
export function storedResult(result: GuardResult): StoredGuardResult {
  return {
    decision: result.decision,
    pack: result.pack,
    stage: result.stage,
    at: result.at,
    checkedAt: result.checkedAt,
    dnd: result.dnd,
    // M20-11: each message keeps the Send Governor's decision.
    ...(result.governor ? { governor: result.governor } : {}),
    reasons: result.reasons.map(({ code, rule, outcome, params }) => ({ code, rule, outcome, params })),
  };
}
