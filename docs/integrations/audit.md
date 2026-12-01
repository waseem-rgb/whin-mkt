# Audit log: how to record (M00-09)

Every create, update, delete and send writes one entry to the company's audit log (FR-00.9), **inside the same transaction** as the change. Code: `apps/api/src/modules/audit/`. Modelled on WHIN-Finance's audit module, simplified.

## Record a change

Inject `AuditService` (the module is global) and call `record` with the transaction client of `Database.inTenant`:

```ts
await this.database.inTenant(tenantId, async (client) => {
  const { rows } = await client.query(`UPDATE … RETURNING …`, […]);
  await this.audit.record(client, {
    action: 'update',                                   // a code from AUDIT_ACTIONS
    record: { type: 'brand', id: brand.id, label: brand.name },
    before: { name: 'Old', status: 'active' },          // updates keep only the fields that changed
    after: { name: 'New', status: 'active' },
    sensitive: ['phone'],                               // optional: written as "[hidden]"
  });
});
```

- **Who, when, from where are automatic.** The person comes from the session (the session guard puts them in the request context); the time is the database's `now()` (UTC); the request id (`X-Request-ID`) and the client address come from the request. Outside a request (a job) the actor is the **system**.
- **Rolled back together.** If the transaction fails after `record`, the entry disappears with the change. Never record outside the change's transaction.
- **An update that changes nothing is not recorded.**
- **New codes**: add the action to `AUDIT_ACTIONS` and the record type to `AUDIT_RECORD_TYPES` (`audit.service.ts`), and their names to `apps/web/src/i18n/messages/audit/*.json` (`audit.action.<camelCase>`, `audit.type.<camelCase>`). The database accepts any lower-case code; the screen shows an unnamed code as itself.

## Agents (M00-08, M02 and later)

An agent always acts **on behalf of** a person. Pass the actor explicitly:

```ts
import { asAgent } from '../audit/audit.service.js';

await this.audit.record(client, {
  action: 'send',
  record: { type: 'campaign', id: campaign.id, label: campaign.name },
  after: { channel: 'whatsapp', recipients: 1200 },     // counts, never addresses
  actor: asAgent('Campaign assistant', { id: approver.id, name: approver.name }),
});
```

The entry keeps the agent's name (`agent_name`) and the person (`actor_id`, `actor_name`); the screen shows the person with an **AI · <agent>** chip, and the "Who" filter finds agent actions under that person. `asUser(person)` names a person who is not signed in (e.g. accepting an invitation); `SYSTEM` names the system.

## What never goes into the log (NFR-05/06)

- Passwords, tokens, codes, secrets and keys: any field named like `password|token|secret|otp|backup|code_hash|api_key` is replaced by `"[hidden]"` (also nested, and also when its value is null, so setting and clearing a key both log without showing it); the database refuses an unhidden value at the top level.
- Personal data not needed to understand the change: **log counts, not addresses** (`recipients: 1200`, not the list); emails are masked (`maskEmail` → `p***@lotus.test`). Mark other personal fields with `sensitive`.

## Security events

Sign-in (after the code), failed sign-in (`step`: `password`, `code` or `locked`) and sign-out are recorded by the sign-in hooks (`identity/auth.ts` → `AuditService.recordForPerson`) in **each company the person belongs to** (an Agency person's in every client company). Sign-in and sign-out name the person as actor; a **failed** attempt is by someone unknown, so the actor is the system (shown as "Unknown visitor") and the person whose account was tried is the **record** — the "Who" filter never counts a stranger's attempts as theirs. An unknown email leaves no entry (there is no company log to hold it).

These entries are written **just after the answer** (`AuditService.later`), so a known and an unknown email take the same time to refuse (no account-guessing by timing). A failed write is logged without personal data and swallowed; shutdown and tests wait with `AuditService.idle()`. Use `later` only for events outside a data change — a change's entry always goes in its own transaction.

Not recorded (decision, M00-09): a person's own **preferences** (language, theme, Favourites) and **switching company** — they are the person's own settings, not company data.

## Reading

`GET /v1/audit` (filters `actorId`, `recordType`, `recordId`, `action`, `from`, `to` — dates are days in the company's time zone — paging with `cursor`, `limit` ≤ 200), `GET /v1/audit/actors`, `GET /v1/audit/export.csv` (same filters; UTF-8 with BOM; cells starting with `= + - @` get a leading `'`; at most 50,000 rows; the export is itself logged). Permission `audit:view` (Owner and Marketing manager, M00-05). The CSV's headers are in the person's own app language; above 50,000 rows the answer carries `X-Audit-Truncated: true` and the screen says so.

## Append-only

`whinmkt_app` has only `SELECT` and `INSERT` on `audit.entries`; a trigger refuses `UPDATE`, `DELETE` and `TRUNCATE` for every role, admins included. Row-level security keeps each company's entries apart.
