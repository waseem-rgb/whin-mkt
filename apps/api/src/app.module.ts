import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ConfigModule } from './config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { ApiErrorFilter } from './errors/api-error.filter.js';
import { HealthModule } from './health/health.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { CountryPacksModule } from './modules/country-packs/country-packs.module.js';
import { IntegrationsModule } from './modules/integrations/integrations.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { InboxModule } from './modules/inbox/inbox.module.js';
import { ContactsModule } from './modules/contacts/contacts.module.js';
import { PrivacyModule } from './modules/privacy/privacy.module.js';
import { SegmentsModule } from './modules/segments/segments.module.js';
import { AiModule } from './modules/ai/ai.module.js';
import { PlanningModule } from './modules/planning/planning.module.js';
import { SpendModule } from './modules/spend/spend.module.js';
import { StrategyModule } from './modules/strategy/strategy.module.js';
import { CampaignsModule } from './modules/campaigns/campaigns.module.js';
import { ContentModule } from './modules/content/content.module.js';
import { StudioModule } from './modules/studio/studio.module.js';
import { EmailModule } from './modules/email/email.module.js';
import { ComplianceModule } from './modules/compliance/compliance.module.js';
import { MessagingModule } from './modules/messaging/messaging.module.js';
import { PushModule } from './modules/push/push.module.js';
import { LeadsModule } from './modules/leads/leads.module.js';
import { PagesModule } from './modules/pages/pages.module.js';
import { JourneysModule } from './modules/journeys/journeys.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { TrackingModule } from './modules/tracking/tracking.module.js';
import { SocialModule } from './modules/social/social.module.js';
import { AdsModule } from './modules/ads/ads.module.js';
import { EventsModule } from './modules/events/events.module.js';
import { LoyaltyModule } from './modules/loyalty/loyalty.module.js';
import { SurveysModule } from './modules/surveys/surveys.module.js';
import { AutopilotModule } from './modules/autopilot/autopilot.module.js';
import { PredictiveModule } from './modules/predictive/predictive.module.js';
import { ProspectsModule } from './modules/prospects/prospects.module.js';
import { InsightsModule } from './modules/insights/insights.module.js';
import { CdpModule } from './modules/cdp/cdp.module.js';
import { McpModule } from './modules/mcp/mcp.module.js';
import { OpenApiModule } from './modules/open-api/open-api.module.js';
import { MarketplaceModule } from './modules/marketplace/marketplace.module.js';
import { PersonalModule } from './modules/personal/personal.module.js';
import { ExperimentsModule } from './modules/experiments/experiments.module.js';
import { AttributionModule } from './modules/attribution/attribution.module.js';
import { AgentsModule } from './modules/agents/agents.module.js';
import { PlatformModule } from './modules/platform/platform.module.js';
import { BackgroundModule } from './background/background.module.js';
import { EventLogModule } from './eventlog/eventlog.module.js';
import { CacheModule } from './cache/cache.module.js';
import { ChannelsCoreModule } from './modules/channels/channels-core.module.js';
import { ChannelsModule } from './modules/channels/channels.module.js';

// One modular NestJS app (ADR-0001). Each WHIN-MKT module (contacts, campaigns, journeys…)
// becomes a Nest module under src/modules/<name> and is listed here.
@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    // M19-01: the background-loop runner (runs the registered loops when PROCESS_ROLE is worker or all).
    BackgroundModule,
    // M19-03: the event log (publish, subscribers and their delivery loop).
    EventLogModule,
    // M19-04: the cache in front of profile and consent reads.
    CacheModule,
    // M20: the Live sending switch every channel's send path asks (and, from M20-11, the Send Governor).
    ChannelsCoreModule,
    ChannelsModule,
    HealthModule,
    // M00-04: sign-in, sessions, companies, brands and people.
    IdentityModule,
    // M00-07: country packs and the rules engine.
    CountryPacksModule,
    // M00-10: links to WHIN-Finance and WHIN-CRM (mock and live), webhooks inbox.
    IntegrationsModule,
    // M00-09: the audit log (every change is recorded here).
    AuditModule,
    // M00-08: the Inbox (approval requests from people and agents).
    InboxModule,
    // M01-01, M01-03, M01-04: contacts, consent ledger and privacy notices.
    ContactsModule,
    // M01-08, M01-05: preference centre, unsubscribe, STOP keywords, rights requests.
    PrivacyModule,
    // M01-06: static lists and dynamic segments.
    SegmentsModule,
    // M02-01, M02-04, M02-05: AI gateway, agent runtime and tools, AI & agents settings.
    AiModule,
    // M03-01, M03-02: marketing plan, goals and budget split.
    PlanningModule,
    // M03-04, M03-03: spend actuals (built in or WHIN-Finance) and budgets sent to Finance.
    SpendModule,
    // M03-05, M03-06: the Strategist agent's plan drafts and pacing alerts.
    StrategyModule,
    // M04-01, M04-04, M04-06: campaigns, their approval and the campaign list.
    CampaignsModule,
    // M05-01, M05-02: brand kits and the asset library.
    ContentModule,
    // M23: the AI Content Studio 2 (pieces, products, images, video, voice, variants, languages, memory, scores, accessibility, kits).
    StudioModule,
    // M06-06, M06-01: email providers per brand, sending domains, provider events, sending gate.
    EmailModule,
    // M07-08: the Compliance guard every send passes (email, WhatsApp, SMS).
    ComplianceModule,
    // M07-09: WhatsApp and SMS providers (bring your own), sender, rates, failover, webhooks.
    MessagingModule,
    // M07-07: push notifications (VAPID / FCM / APNs set-up, subscribe prompt, pushes and their report).
    PushModule,
    // M08-01, M08-04: the lead intake, forms (builder, hosted page, embed, spam protection) and lead scoring.
    LeadsModule,
    // M08-02, M08-03: landing pages (blocks, versions, custom domains) and pop-ups with the site script.
    PagesModule,
    // M09-04, M09-02, M09-03: journeys (durable engine, triggers from the journey outbox, actions).
    JourneysModule,
    // M10-02, M10-03, M10-04: funnel report, campaign ROI and attribution models.
    AnalyticsModule,
    // M11-01, M11-02, M11-03: website tracking, the cookie consent banner, UTM rules and short links.
    TrackingModule,
    // M12-01, M12-02: connected social accounts and the post scheduler.
    SocialModule,
    // M13-01, M13-02: ad accounts with the daily sync of campaigns and spend, ad audiences.
    AdsModule,
    // M14-01, M14-03: events and registration (capacity, waitlist, calendar invites), QR check-in.
    EventsModule,
    LoyaltyModule,
    SurveysModule,
    // M17-01, M17-02, M17-03: autopilot, send-time optimisation, predictive scores.
    AutopilotModule,
    // M24: Predictive 2 (lifetime value, next purchase, affinity, best channel, forecasts, lookalikes).
    PredictiveModule,
    ProspectsModule,
    // M25: Ask your data and insights.
    InsightsModule,
    // M17-04: the MCP server (assistant tokens, the MCP endpoint).
    McpModule,
    // M22-09: the public API v1 and its keys.
    OpenApiModule,
    // M22-10: the marketplace (connectors and partner apps).
    MarketplaceModule,
    // M21: the customer data platform.
    CdpModule,
    // M26: the personalisation engine.
    PersonalModule,
    // M27: experimentation (real A/B sends, tests, holdouts).
    ExperimentsModule,
    // M28: Attribution 2 (data-driven attribution, mix model, lift tests, full funnel, CFO report).
    AttributionModule,
    // M29: Agents 2 (policy engine, tool loop, simulation, memory, the agent team).
    AgentsModule,
    // Hosted test site: the platform admin portal (/v1/platform, PLATFORM_ADMIN_EMAILS only).
    PlatformModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: ApiErrorFilter }],
})
export class AppModule {}
