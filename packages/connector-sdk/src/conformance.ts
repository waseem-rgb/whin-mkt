// M22-10: the conformance harness. Every connector, built in or from a partner, must pass it before
// it is offered: a valid definition, pages that are complete and resumable from their cursor, and
// (when it takes webhooks) a signature check that accepts a signed body and refuses a changed body,
// a wrong secret and, for timestamped schemes, an old request.
import { type ConnectorDefinition, problemsOf } from './define.ts';

export type Check = { name: string; ok: boolean; detail?: string };
export type ConformanceReport = { connector: string; passed: boolean; checks: Check[] };

export type ConformanceFixture = {
  /** What a company would type to connect (practice values). */
  credentials?: Record<string, string>;
  /** Page size the harness asks for (small, so cursors are exercised). */
  pageSize?: number;
  webhook?: {
    secret: string;
    body: string;
    method?: string;
    url?: string;
    /** The headers the provider would send for this body at this time. */
    sign: (body: string, secret: string, now: Date) => Record<string, string>;
    /** True when the scheme carries a time, so a 20-minute-old request must be refused. */
    timestamped?: boolean;
  };
};

const MAX_PAGES = 200;

export async function runConformance(connector: ConnectorDefinition, fixture: ConformanceFixture = {}): Promise<ConformanceReport> {
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail?: string) => checks.push(detail && !ok ? { name, ok, detail } : { name, ok });
  const problems = problemsOf(connector);
  check('definition is valid', problems.length === 0, problems.join('; '));
  if (problems.length) return { connector: String(connector.id), passed: false, checks };

  const limit = fixture.pageSize ?? 3;
  for (const object of connector.objects.filter((one) => one.direction === 'in')) {
    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    let shapeOk = true;
    let repeatOk = true;
    let error: string | null = null;
    try {
      do {
        const page = await connector.pull({ object: object.key, cursor, limit, credentials: fixture.credentials ?? {} });
        pages += 1;
        if (!page || !Array.isArray(page.records)) {
          shapeOk = false;
          break;
        }
        if (page.records.length > limit) shapeOk = false;
        for (const record of page.records) {
          if (typeof record?.id !== 'string' || !record.id || typeof record.data !== 'object' || record.data === null || Array.isArray(record.data)) shapeOk = false;
          else if (seen.has(record.id)) repeatOk = false;
          else seen.add(record.id);
        }
        if (page.cursor !== null && typeof page.cursor !== 'string') shapeOk = false;
        if (page.cursor !== null && page.cursor === cursor) {
          repeatOk = false;
          break;
        }
        cursor = page.cursor;
      } while (cursor !== null && pages < MAX_PAGES);
    } catch (thrown) {
      error = (thrown as Error).message;
    }
    check(`${object.key}: pull answers pages of records`, error === null && shapeOk, error ?? 'a record without an id or data, a page over the size asked, or a bad cursor');
    check(`${object.key}: each record once across pages`, error === null && repeatOk, 'a record came back on a later page, or the cursor did not move');
    check(`${object.key}: the last page ends the cursor`, error === null && cursor === null, `still a cursor after ${MAX_PAGES} pages`);
  }

  if (connector.verifyWebhook) {
    const webhook = fixture.webhook;
    if (!webhook) check('webhook: a signed sample is given to the harness', false, 'the connector checks webhooks: give fixture.webhook');
    else {
      const now = new Date();
      const input = (body: string, headers: Record<string, string>, secret = webhook.secret) => ({ body, headers: lower(headers), secret, method: webhook.method ?? 'POST', url: webhook.url ?? 'https://mkt.example/v1/public/connector-webhooks/x', now });
      const headers = webhook.sign(webhook.body, webhook.secret, now);
      check('webhook: a signed body is accepted', connector.verifyWebhook(input(webhook.body, headers)).ok);
      check('webhook: a changed body is refused', !connector.verifyWebhook(input(`${webhook.body} `, headers)).ok);
      check('webhook: another secret is refused', !connector.verifyWebhook(input(webhook.body, headers, `${webhook.secret}-other`)).ok);
      check('webhook: no signature is refused', !connector.verifyWebhook(input(webhook.body, {})).ok);
      if (webhook.timestamped) {
        const old = webhook.sign(webhook.body, webhook.secret, new Date(now.getTime() - 20 * 60_000));
        const verdict = connector.verifyWebhook(input(webhook.body, old));
        check('webhook: an old request is refused', !verdict.ok);
      }
    }
  }
  return { connector: connector.id, passed: checks.every((one) => one.ok), checks };
}

function lower(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
}

/** Pages over a fixed list (offset cursors): what a simple connector or a mock may use for pull. */
export function pageOf<T extends { id: string }>(items: readonly T[], cursor: string | null, limit: number, data: (item: T) => Record<string, unknown>) {
  const start = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
  const slice = items.slice(start, start + limit);
  return { records: slice.map((item) => ({ id: item.id, data: data(item) })), cursor: start + limit < items.length ? String(start + limit) : null };
}
