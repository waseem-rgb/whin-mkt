import { Injectable } from '@nestjs/common';
import { ApiError } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { loadPacks, PACKS_DIRECTORY } from './pack-schema.js';
import type { CheckResult, LoadedPack, Send } from './pack-types.js';
import { type Localise, localiseCategory, type ReasonCode, reasonMessage } from './reason-messages.js';
import { checkSend } from './rules.js';

/** Jurisdictions a company can be in (tenant.companies); India's single "national" one is none. */
const COMPANY_JURISDICTIONS = ['mainland', 'difc', 'adgm'] as const;
export type CompanyDefaults = {
  currency: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  numberFormat: 'lakh' | 'international';
  jurisdiction: (typeof COMPANY_JURISDICTIONS)[number] | null;
};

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

  /**
   * M00-11: what a new company in this country starts with — currency, time zone, fiscal year
   * (India April, UAE January), number grouping and, where the country has them, the first
   * jurisdiction (UAE: mainland). The packs are the only source of these defaults.
   */
  companyDefaults(code: string): CompanyDefaults {
    const pack = this.get(code);
    const jurisdiction = pack.jurisdictions[0]?.code;
    return {
      currency: pack.currency,
      timeZone: pack.timeZone,
      fiscalYearStartMonth: pack.fiscalYearStartMonth,
      numberFormat: pack.numberGrouping,
      jurisdiction: jurisdiction && (COMPANY_JURISDICTIONS as readonly string[]).includes(jurisdiction) ? (jurisdiction as CompanyDefaults['jurisdiction']) : null,
    };
  }

  /** The engine's answer with each reason's sentence in `language`. */
  check(pack: LoadedPack, send: Send, language: Language, now = new Date()): LocalisedResult {
    const result = checkSend(pack, send, now);
    const localise = this.localiserOf(pack);
    return {
      ...result,
      reasons: result.reasons.map((reason) => ({
        ...reason,
        message: reasonMessage(reason.code as ReasonCode, reason.params, language, localise),
      })),
    };
  }

  /** M07-08: the engine's answer with each reason's sentence in English, Arabic and Hindi. */
  checkAllLanguages(pack: LoadedPack, send: Send, now = new Date()): Omit<CheckResult, 'reasons'> & { reasons: Array<CheckResult['reasons'][number] & { text: Record<Language, string> }> } {
    const result = checkSend(pack, send, now);
    const localise = this.localiserOf(pack);
    return {
      ...result,
      reasons: result.reasons.map((reason) => ({
        ...reason,
        text: {
          en: reasonMessage(reason.code as ReasonCode, reason.params, 'en', localise),
          ar: reasonMessage(reason.code as ReasonCode, reason.params, 'ar', localise),
          hi: reasonMessage(reason.code as ReasonCode, reason.params, 'hi', localise),
        },
      })),
    };
  }

  /** Purposes and jurisdictions are named in the pack, in each language. */
  private localiserOf(pack: LoadedPack): Localise {
    return (name, value, lang) => {
      if (name === 'purpose') return pack.consent.purposes.find((p) => p.purpose === value)?.label[lang];
      if (name === 'jurisdiction') return pack.jurisdictions.find((j) => j.code === value)?.name[lang];
      return localiseCategory(name, value, lang);
    };
  }
}
