// M04-05: the campaign's A/B tests as one plain text, kept on the campaign (campaigns.ab_digest) and
// in its approved snapshot. Message content is a material field: when this text changes on an
// approved campaign, the wave-1 re-approval rules apply and the approver sees the old and new text.
// No imports, so the seed script can use it too.

export type DigestTest = {
  name: string;
  variable: string;
  channel: string;
  metric: string;
  testPercent: string;
  waitHours: number;
  startsAt: string | null;
  /** M27-01: a real test says so (a practice test's text is as before). */
  delivery?: 'real' | 'practice';
  /** M27-03: named only when not the classic fixed test. */
  method?: string;
  bandit?: boolean;
  variants: { label: string; share: string; subject: string; content: string; offer: string; sendAt: string | null }[];
};

/** Every test's definition (never its status or results), in creation order; null when there are none. */
export function abDigest(tests: readonly DigestTest[]): string | null {
  if (!tests.length) return null;
  return tests
    .map((t, index) => {
      // The test's name is not content (renaming changes nothing that is sent).
      const head = `Test ${index + 1} · ${t.variable} · ${t.channel} · ${t.metric} · ${t.testPercent}% test group · ${t.waitHours} h${t.startsAt ? ` · ${t.startsAt}` : ''}${t.delivery === 'real' ? ' · real send' : ''}${t.method && t.method !== 'fixed' ? ` · ${t.method}` : ''}${t.bandit ? ' · bandit' : ''}`;
      const lines = t.variants.map((v) => {
        const parts = [`${v.label} ${v.share}%`, v.subject && `“${v.subject}”`, v.content, v.offer && `[${v.offer}]`, v.sendAt].filter(Boolean);
        return `  ${parts.join(' · ')}`;
      });
      return [head, ...lines].join('\n');
    })
    .join('\n');
}
