# AI-first full suite: plan to implement the whole blueprint

Owner direction, 11 Dec 2026: implement **every capability** in *AI-First Full-Suite Marketing Platform — Product & Implementation Blueprint* (the owner's file), strictly. This plan maps each capability to:
- what WHIN-MKT has today;
- what is missing;
- the new module and story that builds it.

Nothing in the blueprint is left out. Every line is listed below.

Status words:
- **Have**: built and working; at most small polish.
- **Partly**: built but missing parts, or practice-only.
- **New**: not built.
- **Outside**: needs something software alone cannot give, such as a paid provider account, an audit firm or an owner decision. We build everything up to that point.

---

## 1. Ground rules for this plan

1. **"Implement" means it works for real.** Each capability ends with a real provider or a real model behind it, not a mock. Mocks stay only for local tests, as today.
2. **Same way of working.** Each module gets:
   - tracker stories with acceptance criteria;
   - a hand-test guide;
   - a fresh review;
   - fix rounds;
   - merge, push and deploy;
   - guide.mkt.whinerp.com updated.
3. **Same rules.**
   - Consent and the Compliance guard before every send.
   - The audit log for every action.
   - People approve anything customer-facing or money-spending, configurable per company.
   - EN/AR/HI, India and UAE first.
4. **Blueprint acceptance numbers are tested.** These are load-tested with a test that must pass before the module closes:
   - 1M messages an hour;
   - profile lookup under 50 ms;
   - event to action under 5 s;
   - decisions under 100 ms.

## 2. Architecture: the one big decision

The blueprint's suggested stack is Kafka/Flink, Temporal, ClickHouse, ScyllaDB/Redis, microservices and Kubernetes. WHIN-MKT today is one NestJS API plus PostgreSQL (ADR-0001). Background work runs on timers inside the API; KNOWN_GAPS lists this many times.

**Recommendation: keep the current stack and add the parts the blueprint's numbers need, each behind an interface so it can be swapped later (module M19):**

| Blueprint piece | What we add | Why |
|---|---|---|
| Event stream (Kafka) | An event log in PostgreSQL with consumers (outbox pattern). Redpanda/Kafka behind the same interface when volume needs it. | Every module already writes to Postgres; no second system to run on one droplet. |
| Workflow engine (Temporal) | A durable job runner (pg-boss style: retries, long waits, idempotent steps), outside the API process. | Fixes the "runs only while the API runs" gaps; journeys with long waits survive restarts. |
| Event analytics (ClickHouse) | ClickHouse for events and analytics once event volume passes the Postgres test numbers. | Ask-your-data and attribution scans. |
| Hot profiles (Redis/Scylla) | Redis cache for profile and decision lookups. | Profile lookup under 50 ms, decisions under 100 ms. |
| Microservices + Kubernetes | Separate worker processes (sending, journeys, scoring, ingestion) from the same code base; Docker Compose now, Kubernetes when there are several servers. | One team, one repo; scales by process type. |
| Regions | Region setting per company; India region first, then EU/US servers. | Data residency. |

A strict rewrite onto the full blueprint stack is possible. It would stop feature work for months, and it is not needed to meet the blueprint's acceptance numbers. **This is decision 1 for the owner.**

---

## 3. Capability map: the 17 must-haves

### 3.1 Omnichannel Campaign Hub
| Capability | Today | Goes to |
|---|---|---|
| Email | Partly: built, real providers coded, test site sends to the test mailbox | M20-01 |
| SMS (India DLT) | Partly: DLT templates built, practice provider only | M20-03 |
| WhatsApp | Partly: Meta Cloud / Twilio-style built, practice only | M20-02 |
| RCS | New | M20-05 |
| Push (web + app) | Partly: web push built; no app push | M20-04, M21 SDKs |
| In-app messages | New | M20-06 |
| Social posts | Partly: practice networks only | M20-07 |
| Paid ads | Partly: practice ad platforms only | M20-08 |
| Voice / IVR | New | M20-09 |
| Direct mail (print APIs) | New | M20-10 |
| On-site pop-ups | Partly: on our landing pages only | M26-04 |
| One campaign → many channels with variants | Have | — |
| Unified calendar, drag to reschedule | Have | — |
| Frequency cap across all channels | Partly: per channel | M20-11 Send Governor |
| Quiet hours by **customer's** time zone | Partly: company time zone | M20-11 |
| Channel fallback (WhatsApp → SMS) | New | M20-12 |
| Delivery webhooks → profile | Partly: email, WhatsApp | M20-01..05 |
| AI: best channel per person | New | M24-05 |
| AI: best send time per person | Have (email); other channels new | M24-05 |
| AI: channel variants from one master message | Partly | M23-06 |
| 1M messages/hour per company | New: load test | M19-06, M20-13 |

### 3.2 Unified Customer Profile (CDP)
| Capability | Today | Goes to |
|---|---|---|
| Ingest: website script, CSV, CRM, forms | Have (CRM practice) | — |
| Ingest: mobile SDK, server events API | New | M21-01, M21-02 |
| Ingest: e-commerce, POS, support desk, call centre | New | M22 connectors |
| Identity resolution, exact match | Have | — |
| Identity resolution, probabilistic (ML) | New | M21-03 |
| Device ID / cookie / CRM ID in one identity graph | Partly | M21-03 |
| Merge and **unmerge**, reversible and audited | Partly: merge only | M21-04 |
| Profile timeline, attributes, consent, scores, segments | Have | — |
| Lifetime value and open tickets on the profile | New | M24-01, M22-05 |
| B2B accounts: companies, buying committee, account score | New | M21-05 |
| Real-time segments ("pricing page in the last 10 min") | New | M21-06 |
| AI profile summary | New | M21-07 |
| Data quality agent | Partly: lead quality only | M29-05 |
| Lookup under 50 ms; real-time segment refresh; batch under 15 min | New: tests | M21-08 |

### 3.3 AI Content Studio
| Capability | Today | Goes to |
|---|---|---|
| Emails, subject lines, SMS, WhatsApp, social, push | Have | — |
| Ad copy, blogs, landing pages, video scripts | Partly | M23-01 |
| Product descriptions (from a catalogue) | New | M23-02 |
| Image generation and editing, resize to every ad format | New | M23-03 |
| Short video (reels, UGC-style ads, animated banners) | New | M23-04 |
| Voice-overs in many languages | New | M23-05 |
| Brand kit: logos, colours, fonts, tone, banned words, approved claims | Have | — |
| More Indian languages (Tamil, Telugu, Bengali, Marathi…) with cultural adaptation | New (EN/AR/HI today) | M23-07 |
| Content library: tags, versions, reuse | Have | — |
| RAG over past best-performing content | New | M23-08 |
| Predicted performance score before sending | New | M23-09 |
| Auto-accessibility (alt text, contrast, readability) | Partly: alt text | M23-10 |
| Brand checker on 100% of output | Have (text); images/video new | M23-03/04 |
| Full multi-channel kit in under 60 s | New | M23-11 (see Wow 8) |

### 3.4 Autonomous AI Agents
| Capability | Today | Goes to |
|---|---|---|
| Campaign Agent: brief → audience, content, journey, ads, schedule; asks approval | Partly: drafts a campaign | M29-01 |
| Optimisation Agent: 24/7, pause losers, shift budget, rewrite weak subject lines | Partly: ad pacing (practice) | M29-02 |
| Insights Agent: daily/weekly briefing | Partly: weekly report | M25-06 |
| Research Agent: competitors, trends, keywords | New | M29-03 |
| Data Hygiene Agent | New | M29-05 |
| Support-to-Marketing Agent | New | M29-06 |
| Approval policy per action type and spend: auto / ask / never | Partly: modes and limits | M29-07 |
| Every action typed as a tool | Partly: 19 tools | M29-08 |
| Planner → executor → reviewer loop, every step logged | Partly | M29-08 |
| Policy engine on every agent action | Partly: role limits | M29-07 |
| Simulation / dry-run mode | New | M29-09 |
| Memory of brand, goals, past learnings | New | M29-10 |
| Reason, inputs, outputs, approver, undo on every action | Have | — |

### 3.5 Hyper-Personalisation
| Capability | Today | Goes to |
|---|---|---|
| 1:1 content blocks chosen per person at send/open | New | M26-01 |
| Website and app personalisation (banners, product sort, pop-ups) | New | M26-04 |
| Next-best-action / next-best-offer (contextual bandits) | New | M26-02 |
| Recommendations (collaborative filtering, embeddings, margin/stock rules) | New | M26-03 |
| Smallest discount that still converts (uplift modelling) | New | M26-05 |
| Live email content (countdown, stock, weather) | New | M26-06 |
| Decisions under 100 ms; uplift vs control shown | New | M26-07 |

### 3.6 Predictive Intelligence
| Capability | Today | Goes to |
|---|---|---|
| Purchase propensity, churn, lead score, best time | Have | — |
| Customer lifetime value (BG/NBD + Gamma-Gamma) | New | M24-01 |
| Next purchase date, product affinity, discount sensitivity | New | M24-02 |
| Best channel | New | M24-05 |
| Lookalike audiences from top customers | Partly: ad audiences (practice) | M24-03 |
| Revenue forecast for campaigns and quarters | New | M24-04 |
| Per-company training, drift check, retrain | Have | — |
| Plain-language explanations (SHAP-style) | Partly: top reasons | M24-06 |
| Scores as segment filters and journey conditions; accuracy on holdout | Partly | M24-07 |

### 3.7 Journey Builder
| Capability | Today | Goes to |
|---|---|---|
| Visual canvas, templates, goals and exits | Have | — |
| Text-to-journey | Partly: tested with the fake AI only | M30-01 |
| Triggers: events, segment entry, dates | Have | — |
| Triggers: segment exit, score thresholds, API calls | New | M30-02 |
| Nodes: send, wait, A/B and condition splits, update profile, webhook | Have | — |
| Nodes: CRM task, Slack/Teams alert, add to ad audience, AI-optimal split | New | M30-03, M30-04 |
| Templates: cart and browse abandonment, back-in-stock, renewal, review request | Partly | M30-05 (needs M22 store events) |
| Simulation with sample customers | Partly | M30-06 |
| Durable engine for long waits; no duplicate sends on retry | Partly | M19-02, M30-07 |
| Edit live journeys; people already in them follow migration rules | New | M30-08 |
| Journey health check (dead ends, loops, drop-offs) | Partly | M30-09 |
| Millions of people in journeys at once | New: test | M30-10 |

### 3.8 Conversational Analytics (Ask Your Data)
| Capability | Today | Goes to |
|---|---|---|
| Ask in plain English / Hindi / Arabic about any metric | Partly: a few figures | M25-01 |
| Semantic layer (trusted metric definitions) | New | M25-02 |
| Text-to-SQL with checks, company isolation, cost limits; "show working" | New | M25-03 |
| Answers as text + chart + table; save to a dashboard; follow-ups | New | M25-04 |
| Scheduled AI reports to email / Slack / WhatsApp | Partly: weekly report in-app | M25-05 |
| Anomaly alerts | Partly: pacing alerts | M25-07 |
| Over 90% right on a benchmark question set | New | M25-08 |

### 3.9 Attribution and ROI
| Capability | Today | Goes to |
|---|---|---|
| First, last, linear, time-decay, position-based | Have | — |
| Data-driven (ML) attribution | New | M28-01 |
| Marketing mix modelling (Bayesian, weekly) | New | M28-02 |
| Incrementality: geo and audience holdouts | New | M28-03 |
| Full funnel incl. B2B opportunities | Partly | M28-04 |
| Cost from ad platforms: ROAS, CAC, payback | Partly: practice ads | M28-05 |
| Offline conversions matched back | Partly | M28-06 |
| Conversions back to Meta CAPI / Google Enhanced Conversions | Partly: practice | M20-08 |
| One-click CFO report; matches Finance revenue | New | M28-07 |

### 3.10 Experimentation
| Capability | Today | Goes to |
|---|---|---|
| A/B tests with auto-winner | Partly: nothing is sent | M27-01 |
| Multivariate; journey, page and offer tests | New | M27-02 |
| Sequential / Bayesian statistics, sample-size calculator | Partly: fixed 95% | M27-03 |
| Bandit mode | New | M27-04 |
| Always-on holdout groups | Partly: send-time control group | M27-05 |
| AI test ideas | New | M27-06 |
| Confidence, lift and recommended action on every test | Partly | M27-03 |

### 3.11 Privacy, Consent, Compliance
| Capability | Today | Goes to |
|---|---|---|
| Consent per channel and purpose; hard block | Have | — |
| Preference centre with topics and frequency | Partly | M38-01 |
| DPDP, TRAI DLT, WhatsApp policies, UAE rules | Have | — |
| GDPR, CCPA/CPRA, CAN-SPAM, CASL | New: country packs | M38-02 |
| Data subject requests | Have | — |
| Deletion across all stores incl. backups (crypto-shredding), proof certificate | New | M38-03 |
| Data residency by region | Partly: AI region setting only | M19-07 |
| PII masking without permission | Have | — |

### 3.12 AI Governance and Brand Safety
| Capability | Today | Goes to |
|---|---|---|
| Guardrails: claims, banned words, tone | Have | — |
| Banned topics, competitor-mention rules | Partly | M38-04 |
| Approval workflows | Have (one step) | — |
| Multi-step approvals (marketer → brand → legal) | New | M38-05 |
| Full AI audit log | Have | — |
| AI content labelling / watermarking | New | M38-06 |
| Bias and fairness checks on targeting | New | M38-07 |
| Bring your own model; model choice per task | Partly | M38-08 |

### 3.13 Integrations and Open Platform
| Capability | Today | Goes to |
|---|---|---|
| Webhooks, Zapier, Make, CSV, MCP server | Have | — |
| Connector framework (OAuth, retries, mapping screen) | New | M22-01 |
| CRM: Salesforce, HubSpot, Zoho; WHIN-CRM live | New | M22-02 |
| Store: Shopify, WooCommerce, Magento | New | M22-03 |
| Payments: Razorpay, Stripe | New | M22-04 |
| Support: Zendesk, Freshdesk, Intercom | New | M22-05 |
| Analytics: GA4, Segment | New | M22-06 |
| Warehouse: Snowflake, BigQuery, Databricks; reverse ETL; warehouse-native audiences | New | M22-07 |
| Slack and Teams (bot, alerts, approvals) | New | M22-08 |
| TikTok, YouTube (plus Meta, Google, LinkedIn live) | New | M20-07, M20-08 |
| Versioned REST API with scoped keys; GraphQL | Partly | M22-09 |
| SDKs: JS, iOS, Android, Flutter, React Native | Partly: website script | M21-01 |
| App marketplace; partner connector SDK (< 1 week to build one) | New | M22-10 |
| "200+ connectors" | Grows over time on the framework; the list above first | M22 and later |

### 3.14 SEO + GEO
| Capability | Today | Goes to |
|---|---|---|
| On-page check, AI titles and descriptions | Partly: sample pages, no real crawl | M31-01 |
| Real crawler, technical SEO, Search Console | New | M31-01, M31-02 |
| Keyword and topic research, content briefs | New | M31-03 |
| Schema markup generated; llms.txt | New | M31-04 |
| AI visibility tracking: ChatGPT, Gemini, Perplexity, Claude, Google AI Overviews | New | M31-05 |
| Recommendations to earn AI citations; competitor share of voice | New | M31-06 |
| Weekly AI Visibility Score | New | M31-07 |

### 3.15 Simple UX
| Capability | Today | Goes to |
|---|---|---|
| Global AI command bar (⌘K) that **acts** ("Create a WhatsApp campaign for VIPs tomorrow 7pm") | Partly: app search + Ask | M37-01 |
| Role-based home screens (CMO, campaign manager, writer, analyst) | Partly | M37-02 |
| Guided onboarding with sample data and industry templates | Partly | M37-03 |
| Mobile app for approvals and live dashboards | New | M37-04 |
| Comments, mentions, tasks, shared workspaces | Partly | M37-05 |
| WCAG 2.2 AA; multi-language | Partly: tested per screen; no audit | M37-06 |
| In-app help powered by AI | Partly | M37-07 |
| First campaign within 15 minutes of sign-up | New: measured | M37-08 |

### 3.16 Real-Time Engagement
| Capability | Today | Goes to |
|---|---|---|
| React in seconds to cart/browse abandonment, price drop, back-in-stock, failed payment, app inactivity | New | M32-01 (with M22 store events) |
| Live visitor view with intent scores | Partly: live visitors, no intent | M32-02 |
| "Target account on the pricing page now" alerts to sales | New | M32-03 |
| Edge script for on-site decisions | New | M32-04 |
| Event to action under 5 s (p95) | New: test | M32-05 |

### 3.17 Cost Efficiency
| Capability | Today | Goes to |
|---|---|---|
| Replace point tools | The whole plan | — |
| Channel cost optimiser (cheapest channel that works) | New | M39-01 |
| Usage and spend dashboard with forecasts and alerts | Partly: AI budget | M39-02 |
| Cost per campaign, per channel, per AI action | Partly | M39-03 |
| Metering of messages, AI tokens, profiles; live billing view | Partly | M39-04 (with the wallet plan in lead-engine.md) |

---

## 4. The 37 wow features

| # | Wow feature | Today | Goes to |
|---|---|---|---|
| 1 | AI CMO co-pilot: quarterly plan that updates itself | Partly: plan drafts | M29-11 |
| 2 | Budget simulator (what-if from MMM) | New | M28-08 |
| 3 | Goal-seeking mode ("₹50 lakh from repeat buyers") | New | M29-12 |
| 4 | Festival and moment engine (festivals, IPL, weather, city holidays) | Partly: country-pack seasons | M29-13 |
| 5 | Digital twin audience | New | M33-01 |
| 6 | Pre-flight campaign score (deliverability, spam, brand fit, predicted results, accessibility) | New | M33-02 |
| 7 | Focus group in a minute (100 synthetic personas) | New | M33-03 |
| 8 | One-click campaign kit (email, landing page, 10 ad sizes, carousel, reel, WhatsApp, SMS, push) | New | M23-11 |
| 9 | AI video studio with avatars, personalised and labelled | New | M34-01 |
| 10 | Creative fatigue detector with fresh variants | New | M34-02 |
| 11 | Competitor creative radar | New | M34-03 |
| 12 | Vernacular voice campaigns (opt-in) | New | M34-04 |
| 13 | Live shopping and shoppable video | New | M34-05 |
| 14 | AI sales agent on WhatsApp and web chat (answers, offers, orders, demos, hand-off) | New | M35-01 |
| 15 | Two-way campaigns: AI replies in context | Partly: conversation inbox | M35-02 |
| 16 | Voice commerce (IVR, voice assistants) | New | M35-03 |
| 17 | Daily AI briefing, text and audio, on WhatsApp/Slack, approve in one tap | New | M25-06 |
| 18 | "Why did this happen?" on any chart | New | M25-09 |
| 19 | Voice of customer hub (reviews, tickets, social, surveys, calls) | Partly: surveys | M36-01 |
| 20 | Social listening and crisis alert | Partly: practice listening | M36-02 |
| 21 | Customer story mode (journey replay) | Partly: timeline | M36-03 |
| 22 | Smart loyalty and gamification (streaks, scratch cards, spin, challenges; AI-tuned rewards) | Partly: points, tiers | M36-04 |
| 23 | Referral and affiliate engine with automatic payouts | Partly: referrals, no payouts | M36-05 |
| 24 | Influencer discovery, matching, ROI, contracts | New | M36-06 |
| 25 | Community and UGC with rights management | New | M36-07 |
| 26 | AI assistant channel (product feeds, agent commerce) | Partly: MCP server | M40-01 |
| 27 | Agent-to-agent marketing readiness | New | M40-02 |
| 28 | Connected TV and digital out-of-home | New | M40-03 |
| 29 | AR try-on and 3D in emails and pages | New | M40-04 |
| 30 | Privacy-first personalisation (on-device, in-region) | New | M38-09 |
| 31 | Green marketing score | New | M39-05 |
| 32 | Undo anything (time machine for campaigns, segments, settings) | Partly: undo on agent actions | M37-09 |
| 33 | "Why?" card on every AI action | Partly | M38-10 |
| 34 | Marketing ops autopilot (UTMs, broken links, tracking, naming) | Partly: UTMs | M29-14 |
| 35 | Meeting-to-campaign | New | M29-15 |
| 36 | Smart approvals (only risky items to legal) | New | M38-05 |
| 37 | Skills and playbooks library | New | M29-16 |

---

## 5. Data model, AI layer, security, pricing, metrics

| Blueprint section | Today | Goes to |
|---|---|---|
| §5 Data model: Profile, Event, Segment, Campaign, Journey, ContentAsset, Experiment, ConsentRecord, AuditLog, AgentAction | Have | — |
| §5 Account (B2B), Touchpoint, Conversion as tables | Partly | M21-05, M28-01 |
| §7 Model router (cost, speed, quality, residency) | Have | — |
| §7 Context builder with RAG | New | M23-08, M29-10 |
| §7 Tool registry | Partly | M29-08 |
| §7 Guardrails, PII redaction | Have | — |
| §7 Evaluation harness, online quality, thumbs up/down | Partly: offline cases | M29-17 |
| §7 Long-term memory | New | M29-10 |
| §7 Cost controls: token budgets, caching, small models | Partly: budgets | M39-04 |
| §7 Agent safety: least privilege, spend and send caps per agent per day, kill switch | Partly: one shared agent role | M29-07 |
| §8 Encryption at rest and in transit | Partly: TLS, encrypted secrets | M38-11 |
| §8 Customer-managed keys | New | M38-11 |
| §8 SSO (SAML/OIDC), MFA, SCIM, field-level permissions | Partly: email-code MFA | M38-12 |
| §8 Data residency India/EU/US | New | M19-07 |
| §8 Pen test, bug bounty, AI red-teaming | **Outside** (external firm); we build the red-team test suite | M38-13 |
| §8 SOC 2 II, ISO 27001/27701/42001, HIPAA | **Outside** (audit firm, months, owner's company); we build the controls and evidence they ask for | M38-14 |
| §8 No training on customer data without opt-in | Have (no training at all) | — |
| §9 Tiers and pricing levers | **Outside** (owner's prices); we build plans, limits and metering | M39-06 |
| §11 Team structure | **Outside** (hiring) | — |
| §12 Success metrics in the product (time to first campaign, % AI-generated, % agent proposals accepted…) | New | M39-07 |
| §13 Risks: deliverability (dedicated IPs, warm-up, reputation) | New | M20-14 |

---

## 6. New modules, in build order

The order follows the blueprint's own phases, starting from what WHIN-MKT already has. Each module needs real provider accounts; these are listed in §7.

**Phase 1: make it real (blueprint Phase 1 gaps)**

| Module | What it delivers | Stories (approx.) |
|---|---|---|
| **M19 Platform core** | Event log and consumers, durable job runner outside the API, Redis cache, worker processes, load-test kit, region per company (India first) | 7 |
| **M20 Real channels and Send Governor** | Live email, WhatsApp, SMS, push, RCS, in-app, social, ads, voice/IVR, direct mail; one frequency cap across channels; customer time zones; fallback; deliverability (dedicated IP, warm-up, reputation) | 14 |
| **M21 Customer data platform** | Events API and SDKs (JS, iOS, Android, Flutter, React Native), identity graph with probabilistic matching and unmerge, B2B accounts, real-time segments, AI profile summary, speed tests | 8 |
| **M22 Integrations hub** | Connector framework; Salesforce, HubSpot, Zoho, WHIN-CRM/Finance live; Shopify, WooCommerce, Magento; Razorpay, Stripe; Zendesk, Freshdesk, Intercom; GA4, Segment; Snowflake, BigQuery, Databricks; Slack, Teams; public API v1 + GraphQL; marketplace | 10 |
| **M23 AI Content Studio 2** | Images, video, voice-overs, product descriptions, more Indian languages, RAG on best content, predicted performance, accessibility, one-click campaign kit | 11 |

**Phase 2: intelligence**

| Module | What it delivers | Stories |
|---|---|---|
| **M24 Predictive 2** | CLV, next purchase, affinity, discount sensitivity, best channel, forecasting, lookalikes, explanations, accuracy on holdout | 7 |
| **M25 Ask your data and insights** | Semantic layer, text-to-SQL with "show working", charts and dashboards, follow-ups, scheduled reports, daily briefing (text + audio), anomaly alerts, "Why did this happen?", benchmark | 9 |
| **M26 Personalisation engine** | Per-person blocks, next-best-offer (bandits), recommendations, web/app personalisation, uplift and smallest discount, live email content, speed and uplift proof | 7 |
| **M27 Experimentation 2** | Real A/B sends, multivariate, journey/page/offer tests, Bayesian/sequential, bandits, always-on holdouts, AI test ideas | 6 |
| **M28 Attribution 2** | Data-driven attribution, MMM, incrementality, B2B pipeline, ROAS/CAC/payback, offline conversions, CFO report, budget simulator | 8 |

**Phase 3: autonomy**

| Module | What it delivers | Stories |
|---|---|---|
| **M29 Agents 2** | Campaign, Optimisation, Research, Data hygiene, Support-to-marketing agents; policy engine per action and spend; dry-run; memory; AI CMO; goal-seeking; festival engine; ops autopilot; meeting-to-campaign; playbooks; evaluation | 17 |
| **M30 Journeys 2** | Real text-to-journey, new triggers and nodes, AI-optimal split, store templates, simulation, durable engine, live-journey versions, health check, scale test | 10 |
| **M31 SEO + GEO** | Real crawler, Search Console, research and briefs, schema and llms.txt, AI visibility tracking, citations and share of voice, weekly score | 7 |
| **M32 Real-time engagement** | Second-by-second triggers, intent scores, sales alerts, edge decisions, under-5-second test | 5 |

**Phase 4: ecosystem and wow**

| Module | What it delivers | Stories |
|---|---|---|
| **M33 Synthetic audiences** | Digital twins, pre-flight score, focus group in a minute | 3 |
| **M34 Creative intelligence** | Avatar video, creative fatigue, competitor radar, vernacular voice, shoppable video | 5 |
| **M35 Conversational commerce** | AI sales agent (WhatsApp, web chat), two-way campaigns, voice commerce | 3 |
| **M36 Voice of customer and growth loops** | VoC hub, real listening and crisis alert, story mode, gamification, affiliate payouts, influencers, UGC | 7 |
| **M37 UX and collaboration** | ⌘K command bar that acts, role homes, industry onboarding, mobile app, collaboration, WCAG 2.2 AA audit, AI help, 15-minute first campaign, undo anything | 9 |
| **M38 Trust, privacy and enterprise security** | Preference topics, more country packs, crypto-shredding, guardrails 2, multi-step and smart approvals, AI labelling, fairness checks, BYO model, privacy-first mode, Why card, keys, SSO/SCIM, red-team suite, certification controls | 14 |
| **M39 Cost, metering and plans** | Channel cost optimiser, usage dashboard, cost per action, metering, green score, plans and limits, product success metrics | 7 |
| **M40 Next-gen channels** | AI-assistant commerce, agent-to-agent offers, CTV/DOOH, AR | 4 |

**Total: 22 new modules, about 180 stories.** That is more than everything built so far (114 stories in M00–M18).

## 7. What only the owner can provide (Outside)

| Needed for | What | When |
|---|---|---|
| M20 | Resend (live now for sign-in), or SES/SendGrid; a sending domain per brand | First |
| M20 | Meta Business verification + a WhatsApp provider (Meta Cloud API or Gupshup/MSG91); approved templates | Phase 1 |
| M20 | India SMS: DLT registration (entity, headers, templates), MSG91/Gupshup account; UAE SMS sender ID | Phase 1 (weeks of paperwork) |
| M20 | Meta, Google Ads, LinkedIn, TikTok, YouTube developer apps and their app reviews | Phase 1 (weeks) |
| M20 | RCS (Google), voice/IVR provider (Exotel/Twilio), print-mail API | Phase 1 |
| M21 | Apple and Google developer accounts (mobile SDK samples, mobile app in M37) | Phase 1 |
| M22 | Sandbox/partner accounts: Salesforce, HubSpot, Zoho, Shopify, Razorpay, Stripe, Zendesk, Freshdesk, Snowflake… | Phase 1 |
| M23, M34 | Image, video, voice and avatar model providers (paid per use) | Phase 1/4 |
| M31 | API access to ChatGPT, Gemini, Perplexity, Claude for AI-visibility panels; Search Console | Phase 3 |
| M19 | Bigger servers for the 1M/hour and real-time tests (the 4 GB droplet will not do) | Phase 1 |
| M38 | Pen-test firm, bug bounty, SOC 2 / ISO auditor | When selling to large companies |
| M39 | Prices for tiers and usage | Before charging |

## 8. Owner decisions, 11 Dec 2026 ("go with the recommendation")

1. **Architecture:** keep the current stack and add the parts in §2, each behind an interface.
2. **Order:** the phases above, starting with M19 Platform core.
3. **Spend:** paid provider accounts are asked for one by one as each module reaches them; nothing is bought without the owner.
4. **M18:** stays open for the owner's hand test; M19 starts alongside.

## Decisions as first asked

1. **Architecture.** Keep the current stack and add the parts in §2 (recommended), or rewrite onto the blueprint's full stack (Kafka, Flink, Temporal, ClickHouse, microservices, Kubernetes)?
2. **Order.** Follow the phases above (recommended: real channels and data first, because agents and AI are only as good as what actually gets sent and measured), or start with a different module?
3. **Spend.** Approve paid provider accounts as each module reaches them (§7). Nothing is bought without the owner.
4. **M18 first.** Close the lead engine module (owner hand test) before M19 starts, as the module gate says, or start M19 alongside?
