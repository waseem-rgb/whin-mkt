# WHIN-MKT — Product plan (v0.1, 1 Dec 2026)

Standalone marketing platform of the WHINERP family (beside WHIN-Finance, WHIN-CRM, WHIN-HR), at its own address (proposed `mkt.whinerp.com`, same pattern as the Finance app). Launch markets: **UAE and India**; built for more countries through "country packs".

---

## 1. Product promise

> **"Your marketing department in one screen — from budget to ROI — run by a 1–2 person team with AI agents doing the legwork."**

Design principles
1. **One flow, not 16 tools.** Every task sits on one spine: **Plan → Budget → Build → Launch → Engage → Measure**. The 16 sub-modules are steps on that spine, not separate products.
2. **Agents propose, people approve.** AI agents draft plans, content, segments, journeys and reports; anything that spends money or contacts customers waits in the Inbox for one-tap approval (configurable per mode).
3. **Compliance built in, not bolted on.** Consent ledger, quiet hours, sender rules and template rules per country are checked automatically before every send.
4. **Same look as WHIN-Finance.** WHINERP UI/UX Handbook v1.0 verbatim: navy header, Menu drawer, Home hero + Top apps, AI suggestion chips, EN / العربية / हिन्दी, light/dark, 1440/834/390.
5. **Standalone first, integrated when linked** ([ADR-0002](adr/0002-standalone-first.md)). WHIN-MKT works completely on its own — its own sign-in, contacts, lead pipeline, budgets, spend and revenue records. When the customer also has WHIN-Finance, WHIN-CRM or WHIN-HR, WHIN-MKT links to them and uses them as the source of truth (budgets and actuals from Finance, revenue from paid invoices, leads to CRM), so ROI is then real ROI.

---

## 2. What the research says (Dec 2026)

| Area | Finding | What we do about it |
| --- | --- | --- |
| India privacy | DPDP Rules 2025 notified 14 Nov 2025; phased: Consent Manager rules from 14 Nov 2026, core obligations (notice, consent, rights, breach) from 14 May 2027. | Ship a DPDP-ready consent ledger, notices in English + scheduled languages, rights requests and breach log **before May 2027** — a selling point. Integrate with registered Consent Managers. |
| India telecom | TRAI TCCCPR 2018 + DLT: registered headers and templates; TRAI–RBI Digital Consent Acquisition (DCA) pilot moving towards a unified digital consent registry. | DLT template IDs on every SMS; DND scrubbing; adapter ready for DCA registry. |
| UAE privacy | Federal PDPL (Decree-Law 45/2021) in force; consent is the default basis for marketing with a right to object; full executive regulations still pending as of mid-2026; a new federal AI & Data authority (June 2026) is expected to finalise them. DIFC/ADGM have their own laws. | Consent-first by default; jurisdiction flag per company (Mainland / DIFC / ADGM); settings kept configurable for the regulations when published. |
| UAE SMS | TDRA: promotional sender IDs must start with `AD-` (counts in 11 chars); promotional window 09:00–18:00 UAE time under Cabinet Resolution 56/2024 (working decision; providers cite 07:00–21:00); opt-out text; local entity needed for promo; consent upload; DNCR. | Sender validator, quiet-hours scheduler, opt-out footer, DNCR scrub — automatic. |
| WhatsApp | Per-message pricing since 1 Jul 2025 by category × country; India marketing ≈ ₹0.86/msg (≈ US$0.0118) since Jan 2026; service-window messages now billed in some cases from Oct 2026; rate cards change ~twice a year. | Native Cloud API (no BSP markup), live cost estimate before send, utility vs marketing classifier, rate-card sync. |
| Ads | Google moves offline conversion imports & enhanced conversions for leads to the **Data Manager API** (new adopters blocked in Google Ads API from 15 Jun 2026). | Build Google connector on Data Manager API from day one; Meta Conversions API; LinkedIn Conversions API. |
| Competition | HubSpot Marketing Hub Pro $800/mo (3 seats), Enterprise $3,600/mo, outcome-priced Breeze agents; Zoho Marketing Plus from ~$25/mo, Zoho Campaigns rebuilt Nov 2026 with native WhatsApp + MCP; Klaviyo/ActiveCampaign shipping "agents that act"; Indian WhatsApp BSPs (AiSensy ₹1,500, Interakt ₹2,799, WATI ≈₹2,699 /mo) are single-channel. | Position: **"HubSpot-depth, WhatsApp-first, ERP-connected, priced for SMEs in INR/AED."** Nobody combines Finance-linked ROI + GCC/India compliance + Arabic/Hindi + agents. |

---

## 3. The hierarchy (data model in plain words)

```
Company (tenant) ─ Brand / business unit ─ Country pack (IN / AE …)
  └─ Marketing plan (year / quarter)            ← Strategist agent drafts it
       └─ Goal (e.g. 400 SQLs, AED 1.2M pipeline)
            └─ Budget (by quarter → campaign → channel)   ← synced with Finance cost centres
                 └─ Campaign (Diwali Sale, Ramadan Offers, Product launch)
                      ├─ Activities: email · WhatsApp · SMS · push · social · ads · event · landing page
                      ├─ Audience (segments, consent-filtered)
                      ├─ Assets (from Content library, approved)
                      ├─ Journeys (automation)
                      └─ Results → leads → MQL → SQL (CRM) → deal → invoice (Finance) → ROI
```

Every record carries: owner, status (handbook words), approval state, cost, attributed revenue.

---

## 4. Modules — grouped on the spine

| Stage | Menu group | Apps (sub-modules) | Must-have v1 |
| --- | --- | --- | --- |
| PLAN | PLAN | Marketing plan & goals · **12 Budget & spend** · **1 Campaigns** (calendar, A/B) | Goal → budget split → campaign calendar |
| BUILD | CREATE | **9 Content & assets** (brand kit, templates, approvals) · **3 Email builder** · **5 Forms & landing pages** · **16 AI Studio** | Drag-and-drop email, forms, landing pages, brand kit |
| REACH | AUDIENCE | **2 Contacts, segments & consent** · **11 Website tracking & UTM** | Dynamic segments, consent ledger, tracking script |
| LAUNCH | CHANNELS | **3 Email** · **7 WhatsApp, SMS, push** — own or third-party providers · **8 Social** (scheduler, unified inbox, listening) · **13 Ads** (Google, Meta, LinkedIn) | Email + WhatsApp + SMS (DLT/TDRA) |
| ENGAGE | AUTOMATE | **4 Journeys** (visual builder, triggers, drips) · **5 Lead generation, capture & scoring** (all sources, one lead inbox, ROI by source) · **10 Events & webinars** · **14 Loyalty & referrals** · **15 Surveys (NPS/CSAT)** | Journeys, scoring, MQL→SQL |
| MEASURE | INSIGHTS | **6 Analytics & attribution** (ROI, funnel, multi-touch) · AI weekly report | Campaign ROI, funnel, first/last/linear attribution |
| ADMIN | ADMINISTRATION | Settings · Country packs · Channels & numbers · Users & roles · Integrations · Audit log · AI guardrails | — |

---

## 5. Three modes (same data, different depth)

| Mode | For | What changes |
| --- | --- | --- |
| **Autopilot** | Owner or 1-person team | Home shows only "approve / edit / skip" cards from agents. Agents plan the month, build content and journeys, run A/B tests, pace budgets. Human approves sends and spend above a limit. |
| **Guided** (default) | 1–3 marketers | Every task is a ≤4-step wizard (handbook stepper): Goal → Audience → Message → Schedule. AI fills each step; user edits. |
| **Expert** | Agencies, larger teams | Full builders, custom fields, raw segment logic, attribution models, API/webhooks, multi-brand. |

Switching mode never changes data — only how much of the machinery is shown.

---

## 6. AI layer — the agent team

| Agent | Does | Needs approval for |
| --- | --- | --- |
| **Strategist** | Turns a goal + budget into a plan, channel mix and calendar; uses last year's results and seasonality (Diwali, Ramadan, Eid, DSF, White Friday, year-end). | Publishing the plan |
| **Content** | Copy, images, email/WhatsApp templates, landing pages, social posts in EN/AR/HI (+ regional Indian languages) in brand voice; checks claims and brand rules. | Sending / publishing |
| **Audience** | Builds segments from plain language ("Dubai customers who bought twice but not in 90 days"); look-alike and churn-risk segments. | — |
| **Journey** | Builds automations from a sentence; suggests next-best action and send time per contact. | Activating a journey |
| **Compliance guard** | Runs before every send: consent, DPDP notice, DLT template, `AD-` prefix, quiet hours, DNCR/DND, WhatsApp category, unsubscribe link. Blocks, never overrides. | — (it is the gate) |
| **Ads** | Syncs Google/Meta/LinkedIn, paces budgets, pauses losers, uploads offline conversions (Data Manager API / CAPI). | Budget changes above limit |
| **Lead** | Scores leads, qualifies on WhatsApp, hands SQLs to WHIN-CRM with a summary. | — |
| **Analyst** | Weekly ROI report, anomaly alerts, answers "why did leads drop?" in plain words with charts. | — |
| **Social & inbox** | Drafts replies, flags sentiment spikes, schedules posts at best times. | Publishing replies on public posts |

Guardrails: confidence chip on every suggestion (handbook AI chip), "why" reasons, Undo, spend caps per agent, audit log of every agent action, data stays in region, no customer data used to train shared models. Agents are exposed over MCP so customers can also drive WHIN-MKT from Claude or other assistants.

---

## 7. One end-to-end flow (what a 1-person team does)

1. **Set goal** — "Get 300 leads for our Dubai showroom this quarter, AED 60,000." 
2. **Strategist agent** drafts plan: 3 campaigns, channel split, calendar → user approves (Inbox).
3. **Budget** posts to Finance as a marketing cost-centre budget; POs/bills tagged to campaigns flow back as actuals.
4. **Content agent** produces email, WhatsApp templates (submitted to Meta), landing page, 12 social posts in EN + AR.
5. **Audience agent** builds segments; consent filter removes non-consented contacts automatically.
6. **Journey agent** wires: form fill → WhatsApp welcome → email nurture → score ≥ 60 → MQL → sales call task in CRM.
7. **Compliance guard** checks each send; **user taps Launch**.
8. **Ads agent** runs Meta lead ads + Google; uploads CRM conversions back.
9. **Analyst agent** reports weekly: spend vs budget, CPL, MQL→SQL, pipeline, revenue from Finance invoices, ROI.

---

## 8. Architecture (summary)

- **Front end:** React + `@whinora/whin-ui` (same package as Finance); PWA for phones.
- **Services:** Contacts & consent (CDP-lite, event store) · Campaign & journey engine (durable workflows) · Messaging gateway (adapters: Meta WhatsApp Cloud API, SMS aggregators with DLT for India and TDRA-registered routes for UAE, email via own MTA/SES with DKIM/SPF/DMARC, FCM/APNs) · Tracking & UTM collector · Ads connectors · Analytics warehouse (columnar) · AI orchestration (agent runtime, tool registry, LLM gateway, evaluations) · Country-pack rules engine.
- **WHIN integration:** shared identity/SSO, shared Inbox for approvals, event bus to CRM (leads, deals) and Finance (budgets, POs, bills, invoices, cost centres).
- **Tenancy & residency:** multi-tenant, multi-company, multi-brand; data hosted in-country (India region, UAE region) per tenant.
- **Open:** REST + webhooks + MCP server; Zapier/Make later.

---

## 9. Roadmap

| Phase | Months | Scope | Exit criterion |
| --- | --- | --- | --- |
| 0 Foundation | 0–2 | Tenant, shell (handbook), contacts, consent ledger, country packs IN/AE, Finance + CRM links | Import contacts with consent proof |
| 1 MVP "Plan to ROI" | 2–6 | Plan & goals, budget (Finance sync), campaigns + calendar, email builder, WhatsApp + SMS, forms/landing pages, journeys, lead scoring → CRM, campaign ROI; lead generation from ad lead forms, portals, click-to-WhatsApp and missed calls; bring-your-own providers; agents: Strategist, Content, Compliance guard, Analyst; **DPDP-ready** | 20 pilot customers (10 IN, 10 AE) live |
| 2 Growth | 6–10 | Social scheduler + unified inbox, content library + approvals, website tracking & UTM, ads integration (Google Data Manager API, Meta CAPI, LinkedIn), multi-touch attribution, events; agents: Ads, Lead, Journey | Customer runs full quarter without other tools |
| 3 Retention & scale | 10–14 | Loyalty & referrals, NPS/CSAT surveys → segments, predictive scoring, send-time optimisation everywhere, Autopilot mode GA, listening | 40% of sends agent-prepared |
| 4 New geographies | 14+ | KSA (PDPL, SDAIA), Oman, Qatar, Bahrain, Egypt; more Indian languages | Country pack per market in ≤ 6 weeks |

---

## 10. Packaging (proposal, to validate)

| Plan | For | Includes | Indicative price |
| --- | --- | --- | --- |
| Starter | 1–2 users, ≤ 2,500 contacts | Email, WhatsApp, forms, 1 journey, Guided mode, AI credits | ₹2,499 / AED 149 per month |
| Growth | ≤ 5 users, ≤ 25,000 contacts | All channels, journeys, ads sync, social, Autopilot, Finance ROI | ₹9,999 / AED 549 per month |
| Pro | Teams, agencies | Multi-brand, attribution models, events, loyalty, API/MCP, SSO | ₹29,999 / AED 1,649 per month |

WhatsApp/SMS charged at cost (Meta / operator rate) with a transparent small platform fee; bundles with WHIN-Finance and WHIN-CRM.

---

## 11. Success measures

Time to first campaign < 30 minutes · ≥ 60% of content agent-drafted and accepted · zero compliance blocks reaching customers · ROI visible for 100% of campaigns with Finance linked · NPS ≥ 50 among 1–2 person teams.

## 12. Open questions for the owner

1. Brand name and address: "WHIN-MKT" at `mkt.whinerp.com`? (logo tag "MKT" on the amber box, like "FIN").
2. Build WhatsApp on Meta Cloud API directly (become a Tech Provider) or partner with a BSP for phase 1?
3. Email sending: own infrastructure or SES/SendGrid first?
4. Which pilot customers (5 India, 5 UAE) and which industries first (retail, real estate, education, clinics)?
