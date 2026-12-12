// All translations, server side. Each area of the app has its own folder in messages/ with
// en.json, ar.json and hi.json (so parallel builders never edit the same file); add the folder
// to NAMESPACES below — one import line per language and one NAMESPACES line per area, kept in
// alphabetical order of the area, so parallel branches add lines in different places. Keys are "<area>.<name>" and must exist in all three languages
// (catalogue.test.ts checks it). The browser only receives the one language a page needs.
import accountAr from './messages/account/ar.json';
import accountEn from './messages/account/en.json';
import accountHi from './messages/account/hi.json';
import adsAr from './messages/ads/ar.json';
import adsEn from './messages/ads/en.json';
import adsHi from './messages/ads/hi.json';
import adleadsAr from './messages/adleads/ar.json';
import adleadsEn from './messages/adleads/en.json';
import adleadsHi from './messages/adleads/hi.json';
import agentTeamAr from './messages/agent-team/ar.json';
import agentTeamEn from './messages/agent-team/en.json';
import agentTeamHi from './messages/agent-team/hi.json';
import aiAr from './messages/ai/ar.json';
import aiEn from './messages/ai/en.json';
import aiHi from './messages/ai/hi.json';
import analyticsAr from './messages/analytics/ar.json';
import analyticsEn from './messages/analytics/en.json';
import analyticsHi from './messages/analytics/hi.json';
import attributionAr from './messages/attribution/ar.json';
import attributionEn from './messages/attribution/en.json';
import attributionHi from './messages/attribution/hi.json';
import assistantsAr from './messages/assistants/ar.json';
import assistantsEn from './messages/assistants/en.json';
import assistantsHi from './messages/assistants/hi.json';
import auditAr from './messages/audit/ar.json';
import auditEn from './messages/audit/en.json';
import auditHi from './messages/audit/hi.json';
import autopilotAr from './messages/autopilot/ar.json';
import autopilotEn from './messages/autopilot/en.json';
import autopilotHi from './messages/autopilot/hi.json';
import authAr from './messages/auth/ar.json';
import authEn from './messages/auth/en.json';
import authHi from './messages/auth/hi.json';
import brandVoiceAr from './messages/brand-voice/ar.json';
import brandVoiceEn from './messages/brand-voice/en.json';
import brandVoiceHi from './messages/brand-voice/hi.json';
import calendarAr from './messages/calendar/ar.json';
import calendarEn from './messages/calendar/en.json';
import calendarHi from './messages/calendar/hi.json';
import cdpAr from './messages/cdp/ar.json';
import cdpEn from './messages/cdp/en.json';
import cdpHi from './messages/cdp/hi.json';
import accountsAr from './messages/accounts/ar.json';
import accountsEn from './messages/accounts/en.json';
import accountsHi from './messages/accounts/hi.json';
import personalAr from './messages/personal/ar.json';
import personalEn from './messages/personal/en.json';
import personalHi from './messages/personal/hi.json';
import experimentsAr from './messages/experiments/ar.json';
import experimentsEn from './messages/experiments/en.json';
import experimentsHi from './messages/experiments/hi.json';
import predictAr from './messages/predict/ar.json';
import predictEn from './messages/predict/en.json';
import predictHi from './messages/predict/hi.json';
import hubAr from './messages/hub/ar.json';
import hubEn from './messages/hub/en.json';
import hubHi from './messages/hub/hi.json';
import identityAr from './messages/identity/ar.json';
import identityEn from './messages/identity/en.json';
import identityHi from './messages/identity/hi.json';
import campaignsAr from './messages/campaigns/ar.json';
import campaignsEn from './messages/campaigns/en.json';
import campaignsHi from './messages/campaigns/hi.json';
import channelsAr from './messages/channels/ar.json';
import channelsEn from './messages/channels/en.json';
import channelsHi from './messages/channels/hi.json';
import commonAr from './messages/common/ar.json';
import commonEn from './messages/common/en.json';
import commonHi from './messages/common/hi.json';
import contentAr from './messages/content/ar.json';
import contentEn from './messages/content/en.json';
import contentHi from './messages/content/hi.json';
import contactsAr from './messages/contacts/ar.json';
import contactsEn from './messages/contacts/en.json';
import contactsHi from './messages/contacts/hi.json';
import conversationsAr from './messages/conversations/ar.json';
import conversationsEn from './messages/conversations/en.json';
import conversationsHi from './messages/conversations/hi.json';
import copilotAr from './messages/copilot/ar.json';
import copilotEn from './messages/copilot/en.json';
import copilotHi from './messages/copilot/hi.json';
import countryPacksAr from './messages/countryPacks/ar.json';
import countryPacksEn from './messages/countryPacks/en.json';
import countryPacksHi from './messages/countryPacks/hi.json';
import emailBuilderAr from './messages/email-builder/ar.json';
import emailBuilderEn from './messages/email-builder/en.json';
import emailBuilderHi from './messages/email-builder/hi.json';
import emailReportsAr from './messages/email-reports/ar.json';
import emailReportsEn from './messages/email-reports/en.json';
import emailReportsHi from './messages/email-reports/hi.json';
import eventsAr from './messages/events/ar.json';
import eventsEn from './messages/events/en.json';
import eventsHi from './messages/events/hi.json';
import loyaltyAr from './messages/loyalty/ar.json';
import loyaltyEn from './messages/loyalty/en.json';
import loyaltyHi from './messages/loyalty/hi.json';
import formsAr from './messages/forms/ar.json';
import formsEn from './messages/forms/en.json';
import formsHi from './messages/forms/hi.json';
import inboxAr from './messages/inbox/ar.json';
import inboxEn from './messages/inbox/en.json';
import inboxHi from './messages/inbox/hi.json';
import insightsAr from './messages/insights/ar.json';
import insightsEn from './messages/insights/en.json';
import insightsHi from './messages/insights/hi.json';
import journeysAr from './messages/journeys/ar.json';
import journeysEn from './messages/journeys/en.json';
import journeysHi from './messages/journeys/hi.json';
import integrationsAr from './messages/integrations/ar.json';
import integrationsEn from './messages/integrations/en.json';
import integrationsHi from './messages/integrations/hi.json';
import importsAr from './messages/imports/ar.json';
import importsEn from './messages/imports/en.json';
import importsHi from './messages/imports/hi.json';
import leadsAr from './messages/leads/ar.json';
import leadsEn from './messages/leads/en.json';
import leadsHi from './messages/leads/hi.json';
import messagingAr from './messages/messaging/ar.json';
import messagingEn from './messages/messaging/en.json';
import messagingHi from './messages/messaging/hi.json';
import noticesAr from './messages/notices/ar.json';
import noticesEn from './messages/notices/en.json';
import noticesHi from './messages/notices/hi.json';
import pagesAr from './messages/pages/ar.json';
import pagesEn from './messages/pages/en.json';
import pagesHi from './messages/pages/hi.json';
import planningAr from './messages/planning/ar.json';
import planningEn from './messages/planning/en.json';
import planningHi from './messages/planning/hi.json';
import preferencesAr from './messages/preferences/ar.json';
import preferencesEn from './messages/preferences/en.json';
import preferencesHi from './messages/preferences/hi.json';
import platformAr from './messages/platform/ar.json';
import platformEn from './messages/platform/en.json';
import platformHi from './messages/platform/hi.json';
import privacyAr from './messages/privacy/ar.json';
import privacyEn from './messages/privacy/en.json';
import privacyHi from './messages/privacy/hi.json';
import pushAr from './messages/push/ar.json';
import pushEn from './messages/push/en.json';
import pushHi from './messages/push/hi.json';
import prospectsAr from './messages/prospects/ar.json';
import prospectsEn from './messages/prospects/en.json';
import prospectsHi from './messages/prospects/hi.json';
import roiAr from './messages/roi/ar.json';
import roiEn from './messages/roi/en.json';
import roiHi from './messages/roi/hi.json';
import rolesAr from './messages/roles/ar.json';
import rolesEn from './messages/roles/en.json';
import rolesHi from './messages/roles/hi.json';
import scoringAr from './messages/scoring/ar.json';
import scoringEn from './messages/scoring/en.json';
import scoringHi from './messages/scoring/hi.json';
import segmentDraftAr from './messages/segment-draft/ar.json';
import segmentDraftEn from './messages/segment-draft/en.json';
import segmentDraftHi from './messages/segment-draft/hi.json';
import sendingAr from './messages/sending/ar.json';
import sendingEn from './messages/sending/en.json';
import sendingHi from './messages/sending/hi.json';
import segmentsAr from './messages/segments/ar.json';
import segmentsEn from './messages/segments/en.json';
import segmentsHi from './messages/segments/hi.json';
import broadcastsAr from './messages/broadcasts/ar.json';
import broadcastsEn from './messages/broadcasts/en.json';
import broadcastsHi from './messages/broadcasts/hi.json';
import sendsAr from './messages/sends/ar.json';
import sendsEn from './messages/sends/en.json';
import sendsHi from './messages/sends/hi.json';
import settingsAr from './messages/settings/ar.json';
import settingsEn from './messages/settings/en.json';
import settingsHi from './messages/settings/hi.json';
import studioAr from './messages/studio/ar.json';
import studioEn from './messages/studio/en.json';
import studioHi from './messages/studio/hi.json';
import surveysAr from './messages/surveys/ar.json';
import surveysEn from './messages/surveys/en.json';
import surveysHi from './messages/surveys/hi.json';
import shellAr from './messages/shell/ar.json';
import shellEn from './messages/shell/en.json';
import shellHi from './messages/shell/hi.json';
import sitesAr from './messages/sites/ar.json';
import sitesEn from './messages/sites/en.json';
import sitesHi from './messages/sites/hi.json';
import socialAr from './messages/social/ar.json';
import socialEn from './messages/social/en.json';
import socialHi from './messages/social/hi.json';
import spendAr from './messages/spend/ar.json';
import spendEn from './messages/spend/en.json';
import spendHi from './messages/spend/hi.json';
import strategyAr from './messages/strategy/ar.json';
import strategyEn from './messages/strategy/en.json';
import strategyHi from './messages/strategy/hi.json';
import templatesAr from './messages/templates/ar.json';
import templatesEn from './messages/templates/en.json';
import templatesHi from './messages/templates/hi.json';
import trackingAr from './messages/tracking/ar.json';
import trackingEn from './messages/tracking/en.json';
import trackingHi from './messages/tracking/hi.json';
import whatsappAr from './messages/whatsapp/ar.json';
import whatsappEn from './messages/whatsapp/en.json';
import whatsappHi from './messages/whatsapp/hi.json';
import type { Locale } from './locale-basics';

const NAMESPACES = {
  account: { en: accountEn, ar: accountAr, hi: accountHi },
  ads: { en: adsEn, ar: adsAr, hi: adsHi },
  adleads: { en: adleadsEn, ar: adleadsAr, hi: adleadsHi },
  agentTeam: { en: agentTeamEn, ar: agentTeamAr, hi: agentTeamHi },
  ai: { en: aiEn, ar: aiAr, hi: aiHi },
  analytics: { en: analyticsEn, ar: analyticsAr, hi: analyticsHi },
  attribution: { en: attributionEn, ar: attributionAr, hi: attributionHi },
  assistants: { en: assistantsEn, ar: assistantsAr, hi: assistantsHi },
  audit: { en: auditEn, ar: auditAr, hi: auditHi },
  auth: { en: authEn, ar: authAr, hi: authHi },
  autopilot: { en: autopilotEn, ar: autopilotAr, hi: autopilotHi },
  brandVoice: { en: brandVoiceEn, ar: brandVoiceAr, hi: brandVoiceHi },
  calendar: { en: calendarEn, ar: calendarAr, hi: calendarHi },
  cdp: { en: cdpEn, ar: cdpAr, hi: cdpHi },
  hub: { en: hubEn, ar: hubAr, hi: hubHi },
  // M24: Predictive 2.
  personal: { en: personalEn, ar: personalAr, hi: personalHi },
  // M27: experimentation.
  experiments: { en: experimentsEn, ar: experimentsAr, hi: experimentsHi },
  predict: { en: predictEn, ar: predictAr, hi: predictHi },
  identity: { en: identityEn, ar: identityAr, hi: identityHi },
  accounts: { en: accountsEn, ar: accountsAr, hi: accountsHi },
  campaigns: { en: campaignsEn, ar: campaignsAr, hi: campaignsHi },
  channels: { en: channelsEn, ar: channelsAr, hi: channelsHi },
  common: { en: commonEn, ar: commonAr, hi: commonHi },
  contacts: { en: contactsEn, ar: contactsAr, hi: contactsHi },
  content: { en: contentEn, ar: contentAr, hi: contentHi },
  conversations: { en: conversationsEn, ar: conversationsAr, hi: conversationsHi },
  copilot: { en: copilotEn, ar: copilotAr, hi: copilotHi },
  countryPacks: { en: countryPacksEn, ar: countryPacksAr, hi: countryPacksHi },
  emailBuilder: { en: emailBuilderEn, ar: emailBuilderAr, hi: emailBuilderHi },
  emailReports: { en: emailReportsEn, ar: emailReportsAr, hi: emailReportsHi },
  events: { en: eventsEn, ar: eventsAr, hi: eventsHi },
  forms: { en: formsEn, ar: formsAr, hi: formsHi },
  loyalty: { en: loyaltyEn, ar: loyaltyAr, hi: loyaltyHi },
  inbox: { en: inboxEn, ar: inboxAr, hi: inboxHi },
  insights: { en: insightsEn, ar: insightsAr, hi: insightsHi },
  imports: { en: importsEn, ar: importsAr, hi: importsHi },
  integrations: { en: integrationsEn, ar: integrationsAr, hi: integrationsHi },
  journeys: { en: journeysEn, ar: journeysAr, hi: journeysHi },
  leads: { en: leadsEn, ar: leadsAr, hi: leadsHi },
  messaging: { en: messagingEn, ar: messagingAr, hi: messagingHi },
  notices: { en: noticesEn, ar: noticesAr, hi: noticesHi },
  pages: { en: pagesEn, ar: pagesAr, hi: pagesHi },
  planning: { en: planningEn, ar: planningAr, hi: planningHi },
  platform: { en: platformEn, ar: platformAr, hi: platformHi },
  preferences: { en: preferencesEn, ar: preferencesAr, hi: preferencesHi },
  privacy: { en: privacyEn, ar: privacyAr, hi: privacyHi },
  push: { en: pushEn, ar: pushAr, hi: pushHi },
  prospects: { en: prospectsEn, ar: prospectsAr, hi: prospectsHi },
  roi: { en: roiEn, ar: roiAr, hi: roiHi },
  roles: { en: rolesEn, ar: rolesAr, hi: rolesHi },
  scoring: { en: scoringEn, ar: scoringAr, hi: scoringHi },
  segmentDraft: { en: segmentDraftEn, ar: segmentDraftAr, hi: segmentDraftHi },
  sending: { en: sendingEn, ar: sendingAr, hi: sendingHi },
  segments: { en: segmentsEn, ar: segmentsAr, hi: segmentsHi },
  broadcasts: { en: broadcastsEn, ar: broadcastsAr, hi: broadcastsHi },
  sends: { en: sendsEn, ar: sendsAr, hi: sendsHi },
  settings: { en: settingsEn, ar: settingsAr, hi: settingsHi },
  // M23: AI Content Studio 2.
  studio: { en: studioEn, ar: studioAr, hi: studioHi },
  surveys: { en: surveysEn, ar: surveysAr, hi: surveysHi },
  shell: { en: shellEn, ar: shellAr, hi: shellHi },
  sites: { en: sitesEn, ar: sitesAr, hi: sitesHi },
  social: { en: socialEn, ar: socialAr, hi: socialHi },
  spend: { en: spendEn, ar: spendAr, hi: spendHi },
  strategy: { en: strategyEn, ar: strategyAr, hi: strategyHi },
  templates: { en: templatesEn, ar: templatesAr, hi: templatesHi },
  tracking: { en: trackingEn, ar: trackingAr, hi: trackingHi },
  whatsapp: { en: whatsappEn, ar: whatsappAr, hi: whatsappHi },
} as const;

type EnglishOf<N> = N extends { en: infer E } ? E : never;
type Union<T> = (T extends unknown ? (x: T) => void : never) extends (x: infer I) => void ? I : never;

/** Every text of one language, by key. */
export type Messages = Union<EnglishOf<(typeof NAMESPACES)[keyof typeof NAMESPACES]>>;
export type MessageKey = keyof Messages & string;

function merged(locale: Locale): Record<string, string> {
  return Object.assign({}, ...Object.values(NAMESPACES).map((namespace) => namespace[locale]));
}

export const MESSAGES: Record<Locale, Record<MessageKey, string>> = {
  en: merged('en') as Record<MessageKey, string>,
  ar: merged('ar') as Record<MessageKey, string>,
  hi: merged('hi') as Record<MessageKey, string>,
};

/** For the completeness test: each area's three catalogues. */
export const CATALOGUES = NAMESPACES as unknown as Record<string, Record<Locale, Record<string, string>>>;
