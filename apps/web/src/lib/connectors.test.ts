// M22-01: the connector screens' word lists and the counts line.
import { describe, expect, it } from 'vitest';
import { CATALOGUES } from '@/i18n/catalogue';
import { CATEGORY_KEYS, COUNT_KEYS, countsText, FIELD_KEYS, LOCATION_KEYS, OBJECT_KEYS, REASON_KEYS, RUN_STATUS_KEYS, STATUS_KEYS, TARGET_KEYS, TRIGGER_KEYS } from './connectors';

const en = CATALOGUES.hub!.en;
const t = (key: string, values: Record<string, string | number> = {}) => (en[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));

describe('connector words (M22)', () => {
  it('every key the screens use exists in all three languages', () => {
    for (const map of [CATEGORY_KEYS, COUNT_KEYS, FIELD_KEYS, LOCATION_KEYS, OBJECT_KEYS, REASON_KEYS, RUN_STATUS_KEYS, STATUS_KEYS, TARGET_KEYS, TRIGGER_KEYS]) {
      for (const key of Object.values(map)) for (const locale of ['en', 'ar', 'hi'] as const) expect(CATALOGUES.hub![locale][key], `${locale} ${key}`).toBeTruthy();
    }
  });

  it('writes a sync run\'s counts in words, leaving out zeros', () => {
    expect(countsText(t as never, { contacts: { received: 6, created: 4, matched: 2, skipped: 0 }, companies: { received: 0 } })).toBe('contacts: 6 received · 4 new · 2 matched — companies: nothing new');
  });
});
