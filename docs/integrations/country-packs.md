# Country packs and the rules engine (M00-07)

Every country rule in WHIN-MKT (consent, quiet hours, sender names, registries, opt-out, holidays, languages, tax label, rate-card source) lives in a **country pack**: one JSON file per country in `apps/api/src/modules/country-packs/packs/<code>.json`. Screens and send paths never hard-code country rules; they ask the rules engine.

## The engine

`checkSend(pack, send, now)` (`country-packs/rules.ts`) is a pure function: no database, no clock except `now` (used when the send has no `scheduledAt`). It returns

```json
{ "pack": "AE", "outcome": "block", "at": "2026-12-01T18:30:00.000Z",
  "checked": ["ae.privacy.pdpl-consent", "ae.sms.ad-prefix", "…"],
  "reasons": [ { "rule": "ae.sms.ad-prefix", "outcome": "block", "code": "sender_prefix_missing", "params": { "prefix": "AD-" } } ] }
```

`outcome` is the worst reason (`block` > `warn` > `pass`). Only rules that warn or block give a reason; `checked` lists every rule that looked at the send. The pack is chosen by the **recipient's** country.

### API

| Method and path | Answer |
| --- | --- |
| `GET /v1/country-packs` | `{ items: [{ code, name, languages, currency, timeZone }] }` |
| `GET /v1/country-packs/:code` | The whole pack (rule links resolved); 404 `not_found` if unknown |
| `POST /v1/country-packs/check` with `{ "send": { … } }` | The result above; each reason also has `message` in the caller's language (`Accept-Language` en / ar / hi). Bad input → 400 `validation_failed` with `fields` |

Needs a session (M00-04) and a permission (M00-05): reading needs `country-packs:view` (every person's role), checking needs `country-packs:check` (not Viewer); see `docs/permissions.md`.

### The send

| Field | Meaning |
| --- | --- |
| `channel` | `email`, `sms`, `whatsapp`, `push` |
| `category` | Default: email/SMS/push `promotional`, `transactional`, `service`; WhatsApp (Meta categories) `marketing`, `utility`, `authentication`, `service`. A pack may set its own list per channel in `channels.<channel>.categories`: India SMS uses the TRAI DLT categories `promotional`, `service-explicit`, `service-implicit`, `transactional` |
| `scheduledAt` | ISO time with offset (`2026-12-01T22:30:00+04:00` or `…Z`); missing = now |
| `recipient` | `country` (picks the pack), `timeZone`?, `consents`: `[{ purpose, status: given | withdrawn | objected }]` oldest first (last one counts), `dndRegistered`? (missing = not checked) |
| `sender` | `smsSenderId`, `dltEntityId`, `dltHeaderId`, `dltTemplateId`, `emailFrom`, `hasUnsubscribeLink`, `whatsappTemplateId`, `whatsappTemplateCategory`, `whatsappTemplateLanguage`, `hasOptOutButton` |
| `content` | `text`, `language` (any letter case, e.g. `EN`, `en-IN`) |
| `company` | `country`, `jurisdiction` (from the company country's pack, e.g. `mainland`, `difc`, `adgm`), `hasLocalEntity` |

## The pack format

| Section | Holds |
| --- | --- |
| `code`, `name` (en/ar/hi), `currency`, `timeZone` (IANA), `languages`, `defaultLanguage`, `numberGrouping` (`lakh` / `international`) | The basics |
| `tax` | `label` (GST, VAT) and a note; tax is calculated by WHIN-Finance |
| `laws[]` | `id`, `name`, `notes`, `source.name` (+ `url`), `moreSources[]`, `inForceFrom`, `phases[]`, `pending` |
| `jurisdictions[]` | `code`, `name` (en/ar/hi), `lawIds` (e.g. UAE mainland, DIFC, ADGM) |
| `consent.purposes[]` | Purpose, `label` (en/ar/hi, used in reason messages), legal basis, note |
| `quietHours` | Named windows: `start`, `end` (`HH:MM`; start allowed, end not), `timeZone`, `recipientTimeZone` (`off`, `warn` or `block`, default `warn`). Which channels and categories a window covers is set only by the rules that link to it |
| `dndRegistries[]` | Do-not-disturb registries (`id`, `name`: `NCPR`, `DNCR`) |
| `channels.<email|sms|whatsapp|push>` | Channel rules: `categories` (optional), sender rules, registration ids, opt-out phrases, template rules |
| `rateCards` | Shape and source only (`source`, `syncedBy`, `dimensions`); a price may appear only in a `sample` with `"sample": true`, which the engine never reads |
| `holidays[]` | `id`, `name` (en/ar/hi), `kind` (holiday, festival, season, shopping), `dates[]` with `year`, `start`, `end`?, `approximate`, `confirmedBy`? (who announced an exact date) |
| `rules[]` | Which generic rule types apply, to which sends, with which parameters (below) |

Any extra section (e.g. the UAE's `consumerProtection`) may be added for rules to link to.

### Rules

```json
{ "id": "ae.sms.ad-prefix", "type": "sender-id-format", "law": "tdra-sms",
  "when": { "channels": ["sms"], "categories": ["promotional"] },
  "outcome": "block",
  "params": "@channels.sms.senderId" }
```

- `id`: stable, starts with the lower-case country code.
- `type`: one of the generic rule types in `rules.ts`.
- `law` (a law id of the pack) **or** `policy` (`product-policy`, `meta-whatsapp-policy`) for rules that are not law: exactly one.
- `when`: channels and/or categories it applies to (missing = all).
- `outcome`: optional; turns a type's failure into `warn` or `block`. Outcomes set in a type's own parameters (`unknownStatus`, `optOutButtonOutcome`, `recipientTimeZone`) win over it.
- `params`: an object, or a link `@a.b.c` into the pack (also allowed as the value of a top-level parameter, e.g. `{ "window": "@quietHours.promotional" }`). Links keep each value in one place.

| Rule type | Parameters | Gives |
| --- | --- | --- |
| `consent-required` | `purpose` | `consent_missing`, `consent_withdrawn` (block) |
| `objection-blocks` | `purpose` | `marketing_objection` (block) |
| `jurisdiction-notice` | `jurisdictions` | `jurisdiction_rules_apply` (warn) |
| `registration-ids-required` | `registry`, `fields` (sender fields) | `registration_ids_missing` (block) |
| `dnd-registry` | `registry` (an id from `dndRegistries`), `unknownStatus` (`pass`, `warn`, `block`: a number not checked yet) | `dnd_registered` (block), `dnd_status_unknown` (as `unknownStatus`) |
| `sender-id-format` | `prefix`, `maxLength` (prefix included) | `sender_id_missing`, `sender_prefix_missing`, `sender_id_too_long` (block) |
| `opt-out-text` | `phrases`, `examples` | `opt_out_text_missing` (block) |
| `local-entity-required` | – | `local_entity_required` (block) |
| `time-window` | `window: { start, end, timeZone?, recipientTimeZone? }` | `outside_promotional_window` (block, with `nextAllowedAt`), `outside_recipient_window` (as `recipientTimeZone`); `…_no_next` variants when no time inside the window on every clock that counts exists within 7 days. Next times are exact instants, daylight saving included |
| `unsubscribe-link` | – | `unsubscribe_link_missing` (block) |
| `whatsapp-template` | `optOutButtonFor` (categories), `optOutButtonOutcome` | `whatsapp_template_missing`, `whatsapp_category_mismatch` (block), `whatsapp_opt_out_missing` (as `optOutButtonOutcome`) |
| `price-with-currency` | `currency`, `currencyWords`, `priceWords` | `price_without_currency` (warn) |
| `language-supported` | – | `language_not_in_pack` (warn) |

Reason texts (EN/AR/HI) are in `country-packs/reason-messages.ts`. Parameters that are words are shown in the reader's language: purposes and jurisdictions from the pack's labels, message categories from `CATEGORY_LABELS`; the API's `params` keep the codes.

## Rules in the shipped packs

India (`in.json`): `in.privacy.dpdp-consent`, `in.sms.dlt-template`, `in.sms.dnd`, `in.sms.promo-window` (10:00–21:00 IST, promotional and service-explicit SMS), `in.app.promo-window` (WhatsApp and push, product policy), `in.email.unsubscribe`, `in.whatsapp.template`, `in.content.language`.

UAE (`ae.json`): `ae.privacy.pdpl-consent`, `ae.privacy.right-to-object`, `ae.privacy.free-zone`, `ae.sms.ad-prefix`, `ae.sms.opt-out-text`, `ae.sms.dncr`, `ae.sms.local-entity`, `ae.sms.promo-window` (09:00–18:00 Dubai, Cabinet Resolution 56/2024), `ae.app.promo-window` (WhatsApp and push, product policy), `ae.email.unsubscribe`, `ae.whatsapp.template`, `ae.consumer.total-price`, `ae.content.language`.

Readings that are not settled law are listed in [../compliance/working-decisions.md](../compliance/working-decisions.md).

## Adding a country (data only)

1. Copy `in.json` or `ae.json` to `<code>.json` (lower case, e.g. `sa.json`) and set `"code": "SA"`.
2. Fill in the basics, laws (with sources), jurisdictions, quiet hours, registries, channel rules, holidays (mark uncertain dates `"approximate": true`; exact non-fixed dates need `confirmedBy`).
3. List the rules from the table above with the country's parameters; give ids like `sa.sms.sender-prefix`.
4. Start the API: the pack is checked at start-up and the API refuses to start, naming every problem, if anything is wrong (unknown rule type, broken link, bad time zone, missing text…).
5. Try it: `POST /v1/country-packs/check` with a send to that country.

Only a rule that none of the generic types can express needs code: add a type to `RULE_TYPES` in `rules.ts` with its reason texts in EN/AR/HI. `pack-schema.test.ts` shows a made-up country added purely as data.
