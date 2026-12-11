# Building a WHIN-MKT connector (partner SDK)

`packages/connector-sdk` (`@whin-mkt/connector-sdk`) is what a partner uses to build a connector for WHIN-MKT. The built-in connectors (Salesforce, Shopify, Stripe, Zendesk, Slack and the rest) pass the same checks, so a partner connector that passes them behaves like one of ours.

It gives you three things:

| Part | What it does |
| --- | --- |
| `defineConnector` | Describes the connector and checks the description once, when it is loaded. It lists every problem at once. |
| Signature helpers | `signHex` / `verifyHex` (HMAC-SHA256 of the body) and `signTimestamped` / `verifyTimestamped` (`t=<seconds>,v1=<hex>`, refused after 5 minutes). All compare in constant time. |
| `runConformance` | The conformance harness: definition, paging, cursors and webhook checks. A connector is offered only when every check passes. |

A worked example is `packages/connector-sdk/examples/formbird.ts`: a made-up form builder whose respondents come in as people.

## 1. Describe the connector

```ts
import { defineConnector, pageOf, verifyTimestamped } from '@whin-mkt/connector-sdk';

export const formbird = defineConnector({
  id: 'formbird',                 // lower case, digits and _ (2–40)
  name: 'Formbird',
  category: 'analytics',          // crm, store, payments, support, analytics, warehouse, collaboration
  auth: 'keys',                   // or 'oauth' (then give oauth.authorizeUrl / tokenUrl, https only)
  credentials: [
    { key: 'workspace', secret: false, required: true },
    { key: 'apiKey', secret: true, required: true },   // secret values are sealed and never shown again
  ],
  objects: [{ key: 'respondents', kind: 'person', direction: 'in' }],
  defaultMapping: { respondents: { email: 'email', name: 'full_name', city: 'city', consentedAt: null } },
  location: 'eu',                 // where your service handles the data: india, uae, eu, us, unknown
  async pull({ object, cursor, limit, credentials }) { /* one page */ },
  verifyWebhook({ body, headers, secret, now }) { /* check the signature */ },
});
```

The rules `defineConnector` checks:

- **Objects** say what the engine does with the records: `person`, `company`, `deal_stage`, `order`, `refund`, `checkout`, `payment`, `ticket`, `analytics_daily` coming in; `contact_out`, `conversion_out`, `warehouse_export` going out. A connector that only takes webhooks (like Segment or Slack) may have no objects, but then it must have `verifyWebhook`.
- **Default mapping** is for person objects only. It fills WHIN-MKT fields (`email`, `phone`, `first_name`, `last_name`, `full_name`, `company_name`, `city`, `country`, or `custom:<key>`). Each field is filled once, and a person object must map an email or a phone. Fields mapped to `null` are not brought in. Companies change the mapping on the connector's mapping screen.
- **Keys connectors** that read or send records ask for at least one required value. A webhook-only connector needs only its webhook secret.

## 2. Pull a page

`pull` gets `{ object, cursor, limit, credentials }` and answers `{ records, cursor }`:

- Each record is `{ id, data }`. `id` is your stable id for the record, and `data` is a flat object of your fields.
- Send at most `limit` records.
- `cursor` is your own string for "where to go on from". WHIN-MKT keeps it between runs and gives it back. Answer `null` when there is nothing more.
- Never send the same record twice in one pass. A changed record comes back in a later run, after the cursor.
- Throw an error for a refused credential or a failure. The engine retries temporary failures with growing waits, up to 5 tries in all. A refused credential stops the run and marks the connection.

For a fixed list (tests, samples), `pageOf(items, cursor, limit, toData)` does the paging with offset cursors.

**What WHIN-MKT does with the records (you do not need to do it):** it matches people by email or phone and fills only empty fields. It never brings back a person who was erased (privacy). Consent comes only from what the person gave. Timeline events are recorded once per your record id. Every run is audited.

## 3. Check webhooks

When your service sends webhooks, WHIN-MKT gives each company's connection its own secret (shown once on the connector page). `verifyWebhook({ body, headers, secret, method, url, now })` gets:

- the raw body (at most 256 KB);
- the headers, with lower-case names;
- that secret.

It answers `{ ok: true }` or `{ ok: false, reason }`. Use the helpers so the compare is constant-time. If your scheme carries a time, refuse old requests. `verifyTimestamped` refuses requests older than 5 minutes.

The hub also limits webhook calls per address and per connection. It keeps each event once (by your event id, or a hash of the body), so a replayed event is not applied twice.

## 4. Pass the harness

```ts
import { runConformance, signTimestamped } from '@whin-mkt/connector-sdk';

const report = await runConformance(formbird, {
  credentials: { workspace: 'acme', apiKey: 'practice' },
  pageSize: 3,
  webhook: {
    secret: 'whsec_practice',
    body: '{"event":"form.submitted"}',
    sign: (body, secret, now) => ({ 'Formbird-Signature': signTimestamped(secret, body, now) }),
    timestamped: true,
  },
});
// report.passed, report.checks: [{ name, ok, detail? }]
```

The checks:

| Check | Passes when |
| --- | --- |
| definition is valid | `defineConnector` finds no problem |
| `<object>`: pull answers pages of records | every page is `{ records, cursor }`, no page is over the size asked, every record has an id and data, and `pull` does not throw |
| `<object>`: each record once across pages | no id comes back on a later page, and the cursor moves |
| `<object>`: the last page ends the cursor | the cursor becomes `null` (within 200 pages) |
| webhook: a signed body is accepted | your check accepts what your `sign` made |
| webhook: a changed body / another secret / no signature is refused | your check refuses each |
| webhook: an old request is refused | (timestamped schemes) a 20-minute-old signature is refused |

Run the SDK's own tests with `pnpm --filter @whin-mkt/connector-sdk test`. The built-in connectors run the same harness in `apps/api/src/modules/integrations/hub/sdk-conformance.test.ts`.

## 5. Offer it

A connector becomes part of WHIN-MKT through a story, which:

- adds its catalogue entry to `apps/api/src/modules/integrations/hub/catalogue.ts` (the same fields as above);
- adds its pull to the live client;
- adds a local mock (seed data and activity) so it can be tried on localhost;
- adds its webhook scheme to `signatures.ts`.

The marketplace then lists it. A company connects it from **Settings → Marketplace** or **Settings → Connectors**. Live use needs the partner's sandbox account (WD-259).

## Partner apps (no connector code)

A partner app that only calls the WHIN-MKT API declares the scopes it needs in `apps/api/src/modules/marketplace/partner-apps.ts`. The scopes are `contacts:read`, `contacts:write`, `events:write`, `segments:read` and `campaigns:read`.

- **Install:** the company's admin sees those scopes and ticks each one to agree. WHIN-MKT then makes an API key with exactly those scopes, shown once (`/v1/open/…`, see **Settings → API keys → API reference**).
- **Uninstall:** the key is revoked at once.
- Both are audited.
