// M26: fills an email's personal variables per recipient at send time ({{block_<key>}}, {{offer_<slot>}};
// recommendations, discounts and live content join in the next stories). Called by the email
// dispatcher after the Compliance guard and the Send Governor have passed the batch, so every
// personalised email is still a checked send. A variable that cannot be filled gives its fallback.
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import type { Language } from '../../errors/messages.js';
import { isPersonalVariable } from '../content/template-rules.js';
import { BlocksService } from './blocks.service.js';
import { OffersService } from './offers.service.js';

const PERSONAL_TOKEN = /\{\{\s*((?:block|offer|discount|live)_[a-z][a-z0-9_]{1,29}|reco_top)\s*(?:\|[^{}]*)?\}\}/g;

/** The personal variables a template (body and block document, as JSON) uses. */
export function personalNamesIn(...parts: unknown[]): string[] {
  const names = new Set<string>();
  for (const part of parts) {
    if (part === null || part === undefined) continue;
    const text = typeof part === 'string' ? part : JSON.stringify(part);
    for (const match of text.matchAll(PERSONAL_TOKEN)) if (isPersonalVariable(match[1]!)) names.add(match[1]!);
  }
  return [...names];
}

export type SendRecipient = { contactId: string | null; ref: string };

@Injectable()
export class PersonalSendService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(BlocksService) private readonly blocks: BlocksService,
    @Inject(OffersService) private readonly offers: OffersService,
  ) {}

  /** Per recipient ref: the personal variables' values (missing ones fall back in the template). */
  async valuesFor(tenantId: string, input: { brandId: string; names: string[]; recipients: SendRecipient[]; language: Language }, now = new Date()): Promise<Map<string, Record<string, string>>> {
    const out = new Map<string, Record<string, string>>(input.recipients.map((item) => [item.ref, {}]));
    if (!input.names.length || !input.recipients.length) return out;
    const keysOf = (prefix: string) => input.names.filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length));
    await this.database.inTenant(tenantId, async (client) => {
      const merge = (values: Map<string, Record<string, string>>) => {
        for (const [ref, found] of values) Object.assign(out.get(ref) ?? {}, found);
      };
      const blockKeys = keysOf('block_');
      if (blockKeys.length) merge(await this.blocks.valuesForSend(client, input.brandId, blockKeys, input.recipients, input.language, now));
      const offerSlots = keysOf('offer_');
      if (offerSlots.length) merge(await this.offers.valuesForSend(client, input.brandId, offerSlots, input.recipients, input.language, now));
    });
    return out;
  }
}
