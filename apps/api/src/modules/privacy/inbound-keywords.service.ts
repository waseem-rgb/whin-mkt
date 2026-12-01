import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { ConsentService } from '../contacts/consent.service.js';
import { type ContactLanguage, isUuid, objectWithOnly, toE164 } from '../contacts/contact-input.js';
import { erasedValues } from '../contacts/tombstones.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { type LoadedPack, privacyOf } from '../country-packs/pack-types.js';

export type InboundMessage = { tenantId: string; channel: 'whatsapp' | 'sms'; from: string; text: string; brandId?: string | null };
export type KeywordOutcome = {
  /** stop / start when the whole message is one of the pack's keywords, else null (an ordinary message). */
  keyword: 'stop' | 'start' | null;
  /** What happened: opted_out, opted_in, already (nothing to change), refused (START not allowed), unknown_sender, none. */
  result: 'opted_out' | 'opted_in' | 'already' | 'refused' | 'unknown_sender' | 'none';
  contacts: number;
  /** The confirmation to send back (the only message allowed after an opt-out), in the contact's language. */
  reply: string | null;
};

/** Lower case, NFC, punctuation and repeated spaces removed: "  Stop! " → "stop", "B  7726" → "b 7726". */
export function normaliseKeyword(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[.!?,;:'"()\-_*؟،।॥]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function keywordOf(pack: LoadedPack, text: string): 'stop' | 'start' | null {
  const said = normaliseKeyword(text);
  if (!said || said.length > 40) return null;
  const same = (word: string) => normaliseKeyword(word) === said || normaliseKeyword(word).replace(/ /g, '') === said.replace(/ /g, '');
  if (privacyOf(pack).optOutKeywords.stop.some(same)) return 'stop';
  if (privacyOf(pack).optOutKeywords.start.some(same)) return 'start';
  return null;
}

/**
 * M01-08: STOP / START keywords on WhatsApp and SMS. M07 hands each inbound message here; today
 * the owner's test form in Settings → Privacy requests does. Keywords and replies come from the
 * country pack of the company (WD-23): STOP withdraws that channel's consent at once; START gives
 * it back only on the same channel, only when the person had given it before and their last
 * change was a STOP keyword.
 */
@Injectable()
export class InboundKeywordsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ConsentService) private readonly consent: ConsentService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
  ) {}

  async handle(message: InboundMessage): Promise<KeywordOutcome> {
    if (message.channel !== 'whatsapp' && message.channel !== 'sms') throw ApiError.invalidFields([{ field: 'channel', code: 'invalid_choice' }]);
    return this.database.inTenant(message.tenantId, async (client) => {
      const { rows: company } = await client.query<{ country: string }>(`SELECT country FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`);
      if (!company[0]) throw ApiError.notFound();
      const pack = this.packs.get(company[0].country);
      const keyword = keywordOf(pack, message.text);
      if (!keyword) return { keyword: null, result: 'none', contacts: 0, reply: null };
      const from = toE164(message.from, company[0].country);
      if (!from) throw ApiError.invalidFields([{ field: 'from', code: 'phone_invalid' }]);
      const column = message.channel === 'whatsapp' ? 'coalesce(whatsapp, phone)' : 'phone';
      const params: unknown[] = [from];
      let brandFilter = '';
      if (message.brandId && isUuid(message.brandId)) {
        params.push(message.brandId);
        brandFilter = `AND $2::uuid = ANY(brand_ids)`;
      }
      const { rows: contacts } = await client.query<{ id: string; language: ContactLanguage; brand_ids: string[] }>(
        `SELECT id, language, brand_ids FROM contacts.contacts
          WHERE status = 'active' AND erased_at IS NULL AND (${column} = $1 OR whatsapp = $1) ${brandFilter}`,
        params,
      );
      const brandName = async (brandId: string | undefined) =>
        brandId ? ((await client.query<{ name: string }>('SELECT name FROM tenant.brands WHERE id = $1', [brandId])).rows[0]?.name ?? '') : '';
      // No brand (an unknown number) or a nameless one: the company's name, never an empty sender.
      const companyName = async () =>
        (await client.query<{ display_name: string }>(`SELECT display_name FROM tenant.companies WHERE id = current_setting('app.tenant_id')::uuid`)).rows[0]?.display_name ?? '';
      const replyOf = async (kind: 'optOut' | 'optIn', language: ContactLanguage, brandId: string | undefined) =>
        privacyOf(pack).keywordReplies[kind][language].replaceAll('{brand}', (await brandName(brandId)) || (await companyName()));
      if (!contacts.length) {
        // An erased person or a stranger: nothing to change; the opt-out is still confirmed.
        const erased = (await erasedValues(client, [{ kind: 'phone', value: from }])).size > 0;
        if (keyword === 'stop') {
          const brand = message.brandId && isUuid(message.brandId) ? message.brandId : undefined;
          return { keyword, result: erased ? 'already' : 'unknown_sender', contacts: 0, reply: await replyOf('optOut', pack.defaultLanguage as ContactLanguage, brand) };
        }
        return { keyword, result: 'unknown_sender', contacts: 0, reply: null };
      }
      const purpose = message.channel;
      let changed = 0;
      let refused = 0;
      for (const contact of contacts) {
        const { rows: history } = await client.query<{ status: string; source: string }>(
          `SELECT status, source FROM contacts.consent_records WHERE contact_id = $1 AND purpose = $2 ORDER BY occurred_at DESC, seq DESC`,
          [contact.id, purpose],
        );
        const latest = history[0];
        if (keyword === 'stop') {
          if (latest && (latest.status === 'withdrawn' || latest.status === 'objected')) continue;
        } else {
          const allowed =
            privacyOf(pack).reOptInByKeyword && latest?.status === 'withdrawn' && latest.source === 'stop_keyword' && history.some((record) => record.status === 'given');
          if (!allowed) {
            if (latest?.status !== 'given') refused++;
            continue;
          }
        }
        await this.consent.record(client, {
          contactId: contact.id,
          purpose,
          status: keyword === 'stop' ? 'withdrawn' : 'given',
          source: 'stop_keyword',
          language: contact.language,
          proof: `${message.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} keyword "${normaliseKeyword(message.text).slice(0, 20)}"`,
        });
        changed++;
      }
      const first = contacts[0]!;
      const brand = message.brandId && isUuid(message.brandId) ? message.brandId : first.brand_ids[0];
      if (keyword === 'stop') return { keyword, result: changed ? 'opted_out' : 'already', contacts: contacts.length, reply: await replyOf('optOut', first.language, brand) };
      if (changed) return { keyword, result: 'opted_in', contacts: contacts.length, reply: await replyOf('optIn', first.language, brand) };
      return { keyword, result: refused ? 'refused' : 'already', contacts: contacts.length, reply: null };
    });
  }

  /** The owner's test form: { channel, from, text, brandId? }. */
  checkBody(body: unknown): Omit<InboundMessage, 'tenantId'> {
    const input = objectWithOnly(body, ['channel', 'from', 'text', 'brandId']);
    const problems = [];
    if (input.channel !== 'whatsapp' && input.channel !== 'sms') problems.push({ field: 'channel', code: 'invalid_choice' as const });
    if (typeof input.from !== 'string' || !input.from.trim() || input.from.length > 30) problems.push({ field: 'from', code: 'field_required' as const });
    if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 1000) problems.push({ field: 'text', code: 'field_required' as const });
    if (input.brandId !== undefined && input.brandId !== null && input.brandId !== '' && !isUuid(input.brandId)) problems.push({ field: 'brandId', code: 'invalid_choice' as const });
    if (problems.length) throw ApiError.invalidFields(problems);
    return { channel: input.channel as 'whatsapp' | 'sms', from: input.from as string, text: input.text as string, brandId: (input.brandId as string) || null };
  }
}
