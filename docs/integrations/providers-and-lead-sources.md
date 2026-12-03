# Providers and lead sources

Status of every third-party integration. Update the status column when an adapter or connector story is built.
Candidates are to be confirmed with the owner and checked for an official API before building.
Every provider and source is optional (ADR-0002, standalone first): WHIN-MKT works with its own direct connections and built-in capture; these adapters let a customer keep what they already use.

## Channel providers (adapters)

| Channel | Provider | Market | Status | Notes |
| --- | --- | --- | --- | --- |
| WhatsApp | Meta Cloud API (direct) | IN, AE | Built (M07-09): adapter (send, templates, media requests), X-Hub-Signature-256 webhook and handshake, live calls behind a flag | **Default.** Tested with fixtures only; real account calls not yet tried; embedded sign-up is M07-01 ([messaging-providers.md](messaging-providers.md)) |
| WhatsApp | Mock (this computer) | Local | Built (M07-09) | Simulated statuses, replies and STOP |
| SMS | Twilio-style (Twilio Programmable Messaging) | Global | Built (M07-09): adapter, X-Twilio-Signature webhook, live calls behind a flag | Tested with fixtures only; real account calls not yet tried |
| SMS | Mock (this computer) | Local | Built (M07-09) | Simulated statuses, replies and STOP |
| WhatsApp | Gupshup | IN | To confirm with owner | |
| WhatsApp | AiSensy | IN | To confirm with owner | |
| WhatsApp | Interakt | IN | To confirm with owner | |
| WhatsApp / SMS | Infobip | AE, IN | To confirm with owner | |
| WhatsApp | Twilio | Global | To confirm with owner | (Twilio SMS is built) |
| SMS | MSG91 | IN | To confirm with owner | DLT |
| SMS | Karix / Tanla | IN | To confirm with owner | DLT |
| SMS | Unifonic | AE | To confirm with owner | TDRA |
| DND / NCPR, DNCR registry | IN, AE | — | Interface built (M07-08), mock list only | Real scrubbing service (DLT operator, TDRA DNCR): to confirm with owner |
| Email | Amazon SES | Global | Built (M06-06): adapter, signed events, live test behind a flag | Real account calls not yet tried ([email-providers.md](email-providers.md)) |
| Email | SendGrid | Global | Built (M06-06): adapter, signed events, live test behind a flag | Real account calls not yet tried ([email-providers.md](email-providers.md)) |
| Email | Brevo | Global | Built (M06-06): adapter, signed events, live test behind a flag | Real account calls not yet tried ([email-providers.md](email-providers.md)) |
| Email | Mailgun | Global | Built (M06-06): adapter, signed events, live test behind a flag | Real account calls not yet tried ([email-providers.md](email-providers.md)) |
| Email | SMTP (generic) | Global | Built (M06-06) | Events via the generic signed format |
| Email | Mock (this computer) | Local | Built (M06-06) | Default; delivers to Mailpit, simulated events |

## Lead sources (connectors)

| Source | Market | Method | Status | Notes |
| --- | --- | --- | --- | --- |
| Meta lead ads | IN, AE | Webhook | Mock built (M08-06); live verifies webhooks, reading leads not built (WD-80) | X-Hub-Signature-256 + verify handshake |
| Google Ads lead forms | IN, AE | Webhook | Mock built (M08-06); live webhook leads taken (WD-80) | Webhook key |
| LinkedIn Lead Gen Forms | IN, AE | Webhook + API | Mock built (M08-06); live verifies webhooks, reading leads not built (WD-80) | X-LI-Signature + challenge |
| Click-to-WhatsApp ads | IN, AE | WhatsApp inbound | Built (M08-08, WD-82) | Meta `referral` on inbound messages |
| IndiaMART | IN | Email / webhook / CSV | Mock built (M08-07, WD-85/86); to confirm with owner | B2B; sample emails only, no calls |
| JustDial | IN | Email / webhook / CSV | Mock built (M08-07); to confirm with owner | Local services |
| Sulekha | IN | Email / webhook / CSV | Mock built (M08-07); to confirm with owner | Local services |
| 99acres / MagicBricks / Housing.com | IN | Email / webhook / CSV | Mock built (M08-07); to confirm with owner | Real estate; 99acres source code `site_ninetynineacres` |
| Bayut / Property Finder / Dubizzle | AE | Email / webhook / CSV | Mock built (M08-07); to confirm with owner | Real estate, classifieds |
| Other directory site | Any | Email / webhook / CSV | Mock built (M08-07) | Generic labels (Name, Email, Mobile…) |
| Missed call (Exotel, Knowlarity, Ozonetel) | IN | Webhook | Mock provider built (M08-08, WD-83); real providers not chosen | Signed webhook per number |
| Website chat | IN, AE | Native | Seam only (M08-09): a registered source type for filters, owner rules and SLA hours; no intake yet | |
| Signed webhook / Zapier / Make | Any | Webhook | Built (M08-09) | [lead-webhook.md](lead-webhook.md): HMAC signature, Idempotency-Key, API key for Zapier / Make |
| CSV upload | Any | Upload | Built (M08-09) | Column mapping, dedupe, consent basis column; consent only with confirmed proof |
| WhatsApp inbound (first message) | IN, AE | WhatsApp inbound | Built (M08-09) | Per brand switch; service-reply-only leads |

## Rules for every adapter and connector
1. Implements the shared interface; no channel logic outside the adapter.
2. Goes through the Compliance guard and the consent ledger.
3. Has a local mock and contract tests.
4. Credentials only in `.env` or the vault (encrypted at rest like M00-10's integration keys).
5. Records cost where the provider charges.
6. Outbound calls to a provider's address follow the integrations address policy (no internal or private addresses; M00-10 SSRF protection).
