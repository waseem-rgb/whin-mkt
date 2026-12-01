import { Injectable } from '@nestjs/common';
import { ApiError } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { loadPacks, PACKS_DIRECTORY } from './pack-schema.js';
import type { CheckResult, LoadedPack, Send } from './pack-types.js';
import { type ReasonCode, reasonMessage } from './reason-messages.js';
import { checkSend } from './rules.js';

export type PackSummary = Pick<LoadedPack, 'code' | 'name' | 'languages' | 'currency' | 'timeZone'>;
export type LocalisedResult = Omit<CheckResult, 'reasons'> & {
  reasons: Array<CheckResult['reasons'][number] & { message: string }>;
};

/**
 * M00-07: the country packs shipped in ./packs, loaded and checked once at start-up (a broken
 * pack stops the API from starting, with every problem named), and the rules engine over them.
 */
@Injectable()
export class CountryPacksService {
  private readonly packs: ReadonlyMap<string, LoadedPack>;

  constructor() {
    this.packs = loadPacks(PACKS_DIRECTORY);
  }

  all(): ReadonlyMap<string, LoadedPack> {
    return this.packs;
  }

  list(): PackSummary[] {
    return [...this.packs.values()].map(({ code, name, languages, currency, timeZone }) => ({
      code,
      name,
      languages,
      currency,
      timeZone,
    }));
  }

  get(code: string): LoadedPack {
    const pack = this.packs.get(code.toUpperCase());
    if (!pack) throw ApiError.notFound();
    return pack;
  }

  /** The engine's answer with each reason's sentence in `language`. */
  check(pack: LoadedPack, send: Send, language: Language, now = new Date()): LocalisedResult {
    const result = checkSend(pack, send, now);
    return {
      ...result,
      reasons: result.reasons.map((reason) => ({
        ...reason,
        message: reasonMessage(reason.code as ReasonCode, reason.params, language),
      })),
    };
  }
}
