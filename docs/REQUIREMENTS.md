# WHIN-MKT — Requirements document

| | |
| --- | --- |
| Product | WHIN-MKT, the marketing platform of WHINERP (beside WHIN-Finance, WHIN-CRM, WHIN-HR) |
| Version | 1.1 draft · 1 Dec 2026 · CHANGE-001 lead generation and providers |
| Launch markets | India, United Arab Emirates (then KSA, Oman, Qatar, Bahrain, Egypt) |
| Related | [PRODUCT_PLAN.md](PRODUCT_PLAN.md) · [WORKFLOW.md](WORKFLOW.md) · [tracker/stories.json](../tracker/stories.json) · [TRACKER.md](../tracker/TRACKER.md) · Design: [UI guidelines](../design/finance-ui-guidelines.md), [UI/UX Handbook (PDF)](../design/WHINERP_UI_UX_Handbook.pdf) |

How to read this document: section 6 lists the requirements per module. Each requirement points to the **stories** (e.g. `M07-06`) that deliver it. The stories, with their acceptance criteria, live in `tracker/stories.json` and are the unit of build, review and testing.

---

## 1. Purpose and scope

WHIN-MKT lets a small or mid-size company — including a marketing team of one or two people — run all of its marketing in one place, in this order:

**Plan → Budget → Build → Launch → Engage → Measure (ROI)**

It is a standalone application at its own address (proposed `mkt.whinerp.com`), with its own deployment. It shares sign-in, the Inbox, the design system and data links with the other WHINERP apps.

In scope (v1 to v3): the 16 sub-modules agreed by the owner (campaigns, audience and consent, email, automation, lead capture and scoring, analytics and attribution, WhatsApp/SMS/push, social, content library, events, website tracking and SEO, budget and spend, ads, loyalty and referrals, surveys, AI layer), plus the foundation they need.

Out of scope for v1: a full CMS/website builder beyond landing pages, a full CDP with identity graphs across devices, paid-media buying outside the platforms' own APIs, telephony/call-centre, a print/out-of-home planner.

## 2. Users and roles

| Role | Typical person | Can |
| --- | --- | --- |
| Owner | Business owner / CEO | Everything; sets limits and agent autonomy; approves above limits |
| Marketing manager | Head of marketing | Plan, budget, campaigns, approvals within limits, settings except billing |
| Marketer | Executive, 1–2 person team | Create content, segments, campaigns, journeys; send within limits |
| Viewer | Sales, finance, management | Read reports and calendars |
| Agency | External agency user | Work on assigned brands only; cannot export contacts |
| AI agent | Strategist, Content, Audience, Journey, Ads, Lead, Analyst, Social, Compliance guard | Act only through registered tools, within the autonomy and limits the owner sets |

Requirements: R-ROLE-1 permissions are checked by the API, not only hidden in the UI. R-ROLE-2 approval limits by audience size and spend. R-ROLE-3 nobody approves their own request. (Stories `M00-05`, `M00-08`)

## 3. Product principles (apply to every story)

1. **One flow.** Every screen shows where it sits on the flow; a new user can go from goal to first send in under 30 minutes.
2. **Agents propose, people approve.** Anything that contacts customers or spends money above the set limits waits in the Inbox.
3. **Compliance by default.** The Compliance guard checks every send; it can block, and it cannot be switched off.
4. **Same look as WHIN-Finance.** The WHINERP UI/UX Handbook v1.0 applies verbatim (see `design/`).
5. **Standalone first, integrated when linked** ([ADR-0002](adr/0002-standalone-first.md)). Every feature works with WHIN-MKT alone (built-in contacts, lead pipeline, budgets, spend and revenue records). WHIN-Finance, WHIN-CRM and WHIN-HR are optional links; when linked they become the source of truth for their data. Reports say where each figure comes from; ROI is never an estimate when revenue comes from recorded payments or Finance.
6. **Three modes, one data set.** Autopilot, Guided (default), Expert change how much is shown, never the data.

## 4. Information hierarchy (core data model)

```
Company (tenant, country pack, currency, time zone)
└─ Brand
   └─ Marketing plan (year / quarter)
      └─ Goal (leads, SQLs, revenue, ROI)
         └─ Budget line (quarter → campaign → channel)  ⇄ Finance cost centre
            └─ Campaign
               ├─ Activity (email · WhatsApp · SMS · push · social · ad · landing page · event)
               ├─ Audience (segment / list, consent-filtered)
               ├─ Assets and templates
               ├─ Journeys
               └─ Results → leads → MQL → SQL (CRM) → deal → invoice (Finance) → ROI
Contact ─ consent records ─ events (visits, forms, messages, purchases) ─ scores
```

Every record has: id, company, brand, owner, status (handbook status words), created/updated by (user or agent), audit trail.

## 5. Modes

| Mode | Who | Behaviour |
| --- | --- | --- |
| Autopilot | Owner / 1 person | Home shows agent proposals as approve / edit / skip cards. Agents prepare plans, content, segments, journeys, ads within limits. |
| Guided (default) | 1–3 marketers | Each create task is a stepper of at most 4 steps; AI pre-fills every step. |
| Expert | Larger teams, agencies | All builders, raw rule editors, attribution settings, API and multi-brand tools visible. |

R-MODE-1 the mode is a user setting with a company default. R-MODE-2 switching mode never changes or hides data permanently. (Stories `M00-03`, `M17-01`)

---

## 6. Functional requirements by module

Build order follows the module numbers. MVP = M00–M10, Phase 2 = M11–M14, Phase 3 = M15–M17. Owner's sub-module numbers are shown in brackets.

### M00 Foundation and app shell
- FR-00.1 Local environment, repository, tracker and workflow tooling. `M00-01`
- FR-00.2 Production stack fixed in an ADR before feature work. `M00-02`
- FR-00.3 WHIN shell: header, Menu drawer, Home hero + Top apps, phone tab bar, themes. `M00-03`
- FR-00.4 Company, brands, users, invitations, WHINERP sign-in. `M00-04`
- FR-00.5 Roles, permissions and approval limits. `M00-05`
- FR-00.6 English, Arabic (RTL), Hindi; Indian number grouping. `M00-06`
- FR-00.7 Country packs as data, with a rules engine. `M00-07`
- FR-00.8 Inbox with approvals from people and agents. `M00-08`
- FR-00.9 Append-only audit log including agent actions. `M00-09`
- FR-00.10 Links to WHIN-Finance and WHIN-CRM, with local mocks. `M00-10`

### M01 Contacts, segments and consent [2]
- FR-01.1 One contact record, de-duplicated, synced with CRM. `M01-01`
- FR-01.2 Import with consent proof; all-or-nothing per file. `M01-02`
- FR-01.3 Purpose-wise consent ledger with proof and withdrawal within 5 minutes. `M01-03`
- FR-01.4 Versioned privacy notices per language. `M01-04`
- FR-01.5 Rights requests: access, correction, erasure, with due dates. `M01-05`
- FR-01.6 Lists and dynamic segments; consent filter on by default. `M01-06`
- FR-01.7 Segment from plain words (Audience agent). `M01-07`
- FR-01.8 Preference centre, one-click unsubscribe, STOP keywords. `M01-08`

### M02 AI core [16]
- FR-02.1 AI gateway with metering, redaction and in-region setting. `M02-01`
- FR-02.2 WHIN AI copilot panel. `M02-02`
- FR-02.3 AI suggestion chip (confidence, reasons, accept, change, dismiss, undo). `M02-03`
- FR-02.4 Agent runtime acting only through registered tools. `M02-04`
- FR-02.5 Autonomy and limits per agent; Compliance guard always on. `M02-05`
- FR-02.6 Brand voice and product knowledge. `M02-06`
- FR-02.7 Evaluation suite in CI. `M02-07`

### M03 Marketing plan, goals and budget [12]
- FR-03.1 Plan and goals with live progress and the hierarchy view. `M03-01`
- FR-03.2 Budget split by quarter, campaign, channel; locked after approval. `M03-02`
- FR-03.3 Budgets created in Finance cost centres. `M03-03`
- FR-03.4 Committed and actual spend from Finance POs and bills. `M03-04`
- FR-03.5 Strategist agent drafts the plan. `M03-05`
- FR-03.6 Pacing alerts. `M03-06`

### M04 Campaigns and calendar [1]
- FR-04.1 Campaign record with guided 4-step creation. `M04-01`
- FR-04.2 Multi-channel activities with automatic UTMs. `M04-02`
- FR-04.3 Calendar with country holidays and seasons. `M04-03`
- FR-04.4 Approval rules. `M04-04`
- FR-04.5 A/B tests with automatic winner. `M04-05`
- FR-04.6 Campaign list (DataGrid) with saved views. `M04-06`

### M05 Content and asset library [9]
- FR-05.1 Brand kit. `M05-01` · FR-05.2 Asset library with auto-resize and AI alt text. `M05-02` · FR-05.3 Templates per channel and language. `M05-03` · FR-05.4 Content approval workflow. `M05-04` · FR-05.5 Content agent drafts. `M05-05`

### M06 Email marketing [3]
- FR-06.1 Domain verification (SPF, DKIM, DMARC). `M06-01` · FR-06.2 Drag-and-drop builder with RTL. `M06-02` · FR-06.3 Send, schedule, send-time option, throttling. `M06-03` · FR-06.4 Bounces, complaints, unsubscribes, suppression. `M06-04` · FR-06.5 Email reports. `M06-05` · FR-06.6 Send through own or third-party email providers (SES, SendGrid, Brevo, Mailgun, SMTP). `M06-06`

### M07 WhatsApp, SMS and push [7]
- FR-07.1 WhatsApp Cloud API connection. `M07-01`
- FR-07.2 Templates with category, languages, opt-out button; Meta review status. `M07-02`
- FR-07.3 Broadcast with cost estimate from the current Meta rate card. `M07-03`
- FR-07.4 Shared inbox with AI reply drafts. `M07-04`
- FR-07.5 India SMS through DLT headers/templates, DND respected. `M07-05`
- FR-07.6 UAE SMS: `AD-` sender, promotional window from the country pack (working decision 09:00–18:00 under Cabinet Resolution 56/2024, see docs/compliance/working-decisions.md WD-15), opt-out, DNCR. `M07-06`
- FR-07.7 Web and app push. `M07-07`
- FR-07.8 Compliance guard on every send, re-checked at send time. `M07-08`
- FR-07.9 Bring-your-own WhatsApp BSP and SMS gateway through provider adapters, with the same compliance rules, cost tracking and optional failover. `M07-09`

### M08 Lead generation, capture and scoring [5]
- FR-08.1 Forms with consent per purpose. `M08-01` · FR-08.2 Landing pages with custom domain, RTL. `M08-02` · FR-08.3 Pop-ups. `M08-03` · FR-08.4 Lead scoring (fit + behaviour, decay). `M08-04` · FR-08.5 MQL → SQL hand-off to CRM with AI summary and SLA. `M08-05`
- FR-08.6 Ad lead forms (Meta, Google, LinkedIn) synced in under 60 s. `M08-06`
- FR-08.7 Leads from directory and property sites through connectors, email parsing or CSV. `M08-07`
- FR-08.8 Click-to-WhatsApp and missed-call leads with a WhatsApp qualifying flow. `M08-08`
- FR-08.9 One lead inbox: every source de-duplicated and tagged, consent basis recorded, auto-reply within 2 minutes, SLA alerts. `M08-09`
- FR-08.10 Cost per lead, cost per SQL and ROI by lead source. `M08-10`

### M09 Journeys and automation [4]
- FR-09.1 Visual canvas. `M09-01` · FR-09.2 Triggers incl. Finance purchases and CRM stages. `M09-02` · FR-09.3 Actions incl. CRM and ad audiences. `M09-03` · FR-09.4 Durable, idempotent engine. `M09-04` · FR-09.5 Journey from a sentence. `M09-05` · FR-09.6 Starter journeys per country. `M09-06`

### M10 Analytics, attribution and ROI [6]
- FR-10.1 Home figures and dashboard. `M10-01` · FR-10.2 Funnel across Marketing, CRM, Finance. `M10-02` · FR-10.3 Campaign ROI on paid invoices. `M10-03` · FR-10.4 Attribution models. `M10-04` · FR-10.5 Analyst agent weekly report. `M10-05`

### M11 Website tracking, UTM and SEO [11] — Phase 2
`M11-01` tracking script · `M11-02` cookie consent · `M11-03` UTM builder · `M11-04` page analytics · `M11-05` SEO checks

### M12 Social media [8] — Phase 2
`M12-01` connect accounts · `M12-02` scheduler · `M12-03` unified inbox · `M12-04` listening

### M13 Ads integration [13] — Phase 2
`M13-01` connect Google/Meta/LinkedIn · `M13-02` audiences · `M13-03` offline conversions (Google **Data Manager API**, Meta and LinkedIn Conversions APIs) · `M13-04` pacing (lead-form sync is delivered earlier in M08-06)

### M14 Events and webinars [10] — Phase 2
`M14-01` events and registration · `M14-02` tickets and payments via Finance · `M14-03` QR check-in · `M14-04` follow-ups

### M15 Loyalty and referrals [14] — Phase 3
`M15-01` points from Finance invoices · `M15-02` rewards and tiers · `M15-03` referral codes

### M16 Surveys and feedback [15] — Phase 3
`M16-01` NPS/CSAT · `M16-02` survey builder · `M16-03` feedback to segments and CRM

### M17 Autopilot and advanced AI [16] — Phase 3
`M17-01` Autopilot mode · `M17-02` send-time optimisation · `M17-03` predictive scores · `M17-04` MCP server

---

## 7. AI requirements

| Id | Requirement |
| --- | --- |
| AI-1 | Every agent acts through tools registered in the agent runtime; tools enforce permissions, limits and the Compliance guard. |
| AI-2 | Every suggestion shows confidence (high ≥ 85%, medium 65–84%, low < 65%), reasons, and Accept / Change / Dismiss; accepted changes can be undone for 30 s. |
| AI-3 | Owner sets per-agent autonomy: Suggest only, Act with approval, Act within limits. Daily caps on sends and spend. |
| AI-4 | All agent runs are logged (inputs, tool calls, outputs, cost) and visible in the audit log. |
| AI-5 | Customer data is processed in the tenant's region and not used to train shared models; PII redaction is available. |
| AI-6 | Agents work in English, Arabic and Hindi; content keeps brand voice and passes banned-word and claim checks. |
| AI-7 | An evaluation suite with golden examples runs in CI per agent. |

Agents: Strategist, Content, Audience, Journey, Compliance guard, Ads, Lead, Analyst, Social & inbox (see PRODUCT_PLAN §6).

## 8. Country packs

### India (IN)
- **DPDP Act 2023 and DPDP Rules 2025** (notified 14 Nov 2025; gazette dated 13 Nov). Consent Manager rules apply from 14 Nov 2026; notice, consent, rights and breach duties from 14 May 2027. Needs: itemised notice in English and on request in scheduled languages, purpose-wise consent, withdrawal as easy as giving, rights requests, breach log, retention rules, Consent Manager integration.
- **TRAI TCCCPR 2018 / DLT**: registered entity, headers and content templates for SMS; DND preferences; TRAI–RBI Digital Consent Acquisition registry adapter when it opens.
- WhatsApp marketing rate approx. ₹0.86 per message (Meta rate card from Jan 2026) — always read from the synced rate card, never hard-coded.
- Promotional window: configurable (default 10:00–21:00 IST).
- Languages EN, HI; GST on any invoice raised (via Finance); lakh/crore grouping.
- Lead sources: a lead from a third-party source may receive only a service reply unless the source passed a valid marketing-consent basis; bought or scraped lists may not be messaged for marketing. Consent basis is stored per lead.

### United Arab Emirates (AE)
- **Federal PDPL (Decree-Law 45/2021)**: consent is the default basis for marketing; right to object to direct marketing. Executive regulations pending — keep retention, response times and transfer rules configurable. DIFC and ADGM selectable per company.
- **TDRA**: promotional SMS sender must begin with `AD-` (within 11 characters); opt-out text (e.g. "send B to 7726"); consent upload; DNCR; local entity required for promotional SMS. Providers cite 07:00–21:00 UAE time for promotional SMS.
- **Cabinet Resolution 56/2024 (telemarketing, in force 27 Aug 2024; penalties Res. 57/2024)**: counts marketing SMS and social messages as telemarketing; marketing only 09:00–18:00; DNCR duties. Working decision: promotional window 09:00–18:00 UAE time until an advisor confirms (see docs/compliance/working-decisions.md WD-15).
- Consumer protection: truthful offers and total prices.
- Languages EN, AR (RTL); VAT on invoices via Finance.
- Lead sources: a lead from a third-party source may receive only a service reply unless the source passed a valid marketing-consent basis; bought or scraped lists may not be messaged for marketing. Consent basis is stored per lead.

R-PACK-1 a new country pack must be addable as data (rules, templates, holidays, languages) within 6 weeks, without code changes to modules. (`M00-07`)

## 9. Integrations

Every integration is **optional** (ADR-0002): WHIN-MKT works without any of them, and each one replaces a built-in source only when the customer links it.

| System | Direction | Data |
| --- | --- | --- |
| WHIN-Finance | ⇄ | Cost centres/budgets out; POs, bills, card spend, invoices, payments in; payment links and credit notes for events/loyalty |
| WHIN-CRM | ⇄ | Contacts and companies both ways; leads/SQLs out; deal stages and outcomes in; tasks out |
| WHIN-HR | ← | Users and teams (optional) |
| WhatsApp Business Platform | ⇄ | Cloud API: messages, templates, webhooks, rate card |
| SMS gateways | → | India: DLT-registered aggregator; UAE: TDRA-registered routes |
| Email | → | Own MTA or provider (decide in ADR); webhooks for bounces/complaints |
| Push | → | Web Push (VAPID), FCM, APNs |
| Google Ads | ⇄ | Ads API for reporting; **Data Manager API** for offline conversions and audiences |
| Meta | ⇄ | Marketing API, Conversions API, lead ads |
| LinkedIn | ⇄ | Marketing API, Conversions API |
| Social networks | ⇄ | Facebook, Instagram, LinkedIn, X, YouTube publishing and inbox |
| Assistants | ← | MCP server (M17-04) |
| Third-party WhatsApp BSPs | ⇄ | Same as WhatsApp Platform, through the provider adapter (candidates: Gupshup, AiSensy, Interakt, Infobip, Twilio …) |
| Third-party SMS gateways | ⇄ | Send, delivery reports, inbound/STOP (candidates: MSG91, Karix/Tanla, Exotel, Infobip, Unifonic, Twilio …) |
| Third-party email providers | ⇄ | Send, webhooks (SES, SendGrid, Brevo, Mailgun, SMTP) |
| Ad lead forms | ← | Meta lead ads, Google Ads lead forms, LinkedIn Lead Gen Forms |
| Directory and property sites | ← | Enquiries via API, email parsing or CSV (candidates: IndiaMART, JustDial, Sulekha, 99acres, MagicBricks, Housing.com, Bayut, Property Finder, Dubizzle) |
| Telephony (missed call) | ← | Exotel, Knowlarity, Ozonetel (UAE provider to be confirmed) |
| Automation platforms | ← | Signed webhook, Zapier, Make |

All integrations have a local mock so every story can be built and hand-tested on localhost.

## 10. Non-functional requirements

| Area | Requirement |
| --- | --- |
| Performance | Pages interactive < 2 s at p95; segment count preview < 2 s for 100k contacts; 1M messages/day per region. |
| Availability | 99.9% monthly for app and sending; journeys resume after outages without double sends. |
| Security | SSO with WHINERP, two-step codes, OWASP ASVS L2, encryption at rest and in transit, secrets in a vault, least privilege. |
| Privacy | Data residency per tenant (India region, UAE region); retention policies per pack; erasure with tombstones. |
| Audit | Append-only logs, kept ≥ 5 years (configurable). |
| Accessibility | WCAG 2.2 AA; axe-core in CI; targets ≥ 40 px (44 px on phones). |
| Languages | EN, AR (RTL), HI from day one; all strings through `t()`. |
| Responsive | 1440, 834, 390 px layouts per handbook. |
| Observability | Structured logs, traces, metrics; alert on send failures and queue lag. |
| Testing | Unit tests for rules; API tests per story; hand-test guide per module; E2E smoke per release. |
| Lead response | New leads de-duplicated and auto-replied within 2 minutes at p95; ad lead-form leads arrive within 60 s. |

## 11. UI requirements

The WHINERP UI/UX Handbook v1.0 and `design/finance-ui-guidelines.md` apply. In short: tokens only; pill buttons, one primary action per page; status words and tones as in the handbook; side sheets for short edits; steppers ≤ 4 steps; DataGrid for lists; record profiles with tab rail; AI chips for every suggestion; at most one banner per page; sentence case; amounts with currency and tabular digits.

WHIN-MKT status words (extension to handbook §8): Draft, Awaiting approval, Scheduled, Running, Paused, Completed, Sent, Delivered, Failed, Published, Archived.

## 12. Open questions

1. Production stack — confirm it matches WHIN-Finance (see `docs/adr/0001-stack.md`).
2. WhatsApp: become a Meta Tech Provider (direct Cloud API) or start through a BSP?
3. Email: own MTA or provider for v1?
4. Hosting regions and providers for India and UAE.
5. Pilot customers (5 IN, 5 AE) and first industries.
6. Which third-party providers (WhatsApp BSP, SMS gateway, email) and lead sources (portals, directories) to build first — by pilot customers' industries.

## 13. Glossary

MQL — marketing-qualified lead. SQL — sales-qualified lead. DLT — TRAI Distributed Ledger Technology registration for SMS. TDRA — UAE Telecommunications and Digital Government Regulatory Authority. DNCR — UAE Do Not Call Registry. DND/NCPR — India's National Customer Preference Register. PDPL — UAE Personal Data Protection Law. DPDP — India's Digital Personal Data Protection Act. BSP — WhatsApp Business Solution Provider. ROI/ROAS — return on investment / on ad spend. MCP — Model Context Protocol.
