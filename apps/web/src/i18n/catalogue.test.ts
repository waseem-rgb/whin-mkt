import { describe, expect, it } from 'vitest';
import { CATALOGUES, MESSAGES } from './catalogue';
import { LOCALES } from './locale-basics';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('translation catalogues (M00-06)', () => {
  for (const [area, languages] of Object.entries(CATALOGUES)) {
    describe(area, () => {
      const english = languages.en;

      it('has the same keys in English, Arabic and Hindi', () => {
        for (const locale of LOCALES) {
          expect(Object.keys(languages[locale]).sort(), `${area}/${locale}.json`).toEqual(Object.keys(english).sort());
        }
      });

      it('has no empty texts and keeps every {placeholder}', () => {
        for (const locale of LOCALES) {
          for (const [key, text] of Object.entries(languages[locale])) {
            expect(text.trim(), `${area}/${locale} ${key}`).not.toBe('');
            expect(placeholders(text), `${area}/${locale} ${key}`).toEqual(placeholders(english[key]!));
          }
        }
      });

      it('names keys "<area>.<name>"', () => {
        for (const key of Object.keys(english)) expect(key).toMatch(/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9-]+)+$/);
      });
    });
  }

  it('no key is defined by two areas', () => {
    const seen = new Map<string, string>();
    for (const [area, languages] of Object.entries(CATALOGUES)) {
      for (const key of Object.keys(languages.en)) {
        expect(seen.get(key), `${key} in ${area} and ${seen.get(key)}`).toBeUndefined();
        seen.set(key, area);
      }
    }
  });

  it('Arabic and Hindi texts are really translated (not copied English), apart from codes and names', () => {
    // Brand names, codes and platform names stay as they are.
    const sameAllowed = /^(countryPacks\.window|date\.(date|dateTime)|meta\.title|ui\.exportCsv|system\.api|home\.eyebrow|appHint\.ads|integrations\.(finance|crm)\.name|channels\.provider\.(ses|sendgrid|brevo|mailgun)|channels\.record\.kind\.(spf|dkim|dmarc)|messaging\.tab\.(whatsapp|sms)|messaging\.field\.accountSid|social\.network\.x|ads\.(platform\.google|purpose\.(whatsapp|sms))|leads\.(source\.(zapier|make|whatsapp)|contactKind\.(whatsapp|sms)|channel\.(whatsapp|sms))|events\.(languageNative\.(en|ar|hi)|consent\.(whatsapp|sms)|ticket\.(google|outlook)))$/;
    for (const locale of ['ar', 'hi'] as const) {
      for (const [key, text] of Object.entries(MESSAGES[locale])) {
        if (sameAllowed.test(key)) continue;
        expect(text, `${locale} ${key}`).not.toBe(MESSAGES.en[key as keyof typeof MESSAGES.en]);
      }
    }
  });
});
