// M18-01 (WD-230): the Google Maps business finder and saved prospects (GET/POST /v1/prospects…).
import type { MessageKey } from '@/i18n/catalogue';

export type Place = {
  placeId: string;
  name: string;
  category: string | null;
  address: string | null;
  /** Short area for lists ("Shivajinagar, Pune"); the full address is on the prospect's page. */
  area: string | null;
  closed: 'temporarily' | 'permanently' | null;
  phone: string | null;
  phoneType: 'mobile' | 'landline' | 'other' | 'invalid' | 'none';
  website: string | null;
  rating: number | null;
  ratings: number | null;
  mapsUrl: string | null;
};

export type FinderStatus = { mode: 'google' | 'mock' | 'off'; dailyCap: number | null; usedToday: number; canSearch: boolean };
export type SearchResult = Place & { savedId: string | null };
export type SearchAnswer = { provider: 'google' | 'mock'; results: SearchResult[]; nextPageToken: string | null; usedToday: number; dailyCap: number | null };

export const PROSPECT_STATUSES = ['new', 'contacted', 'interested', 'not_interested', 'do_not_contact', 'converted'] as const;
export type ProspectStatus = (typeof PROSPECT_STATUSES)[number];

export type Prospect = {
  id: string;
  placeId: string;
  provider: 'google' | 'mock';
  brand: { id: string; name: string } | null;
  campaign: { id: string; name: string } | null;
  owner: { id: string; name: string } | null;
  status: ProspectStatus;
  leadId: string | null;
  notes: string | null;
  searchText: string | null;
  createdAt: string;
  place: Place | null;
  phoneCheck: PhoneCheck;
};
export type ProspectList = { items: Prospect[]; total: number; page: number; pageSize: number; mode: FinderStatus['mode'] };

/** Is the number right? A call says for sure; until then, what the number looks like. */
export const PHONE_CHECKS = ['confirmed', 'wrong_number', 'mobile', 'landline', 'other', 'invalid', 'none', 'unknown'] as const;
export type PhoneCheck = (typeof PHONE_CHECKS)[number];
export const PHONE_CHECK_LABEL: Record<PhoneCheck, MessageKey> = {
  confirmed: 'prospects.phone.confirmed',
  wrong_number: 'prospects.phone.wrongNumber',
  mobile: 'prospects.phone.mobile',
  landline: 'prospects.phone.landline',
  other: 'prospects.phone.other',
  invalid: 'prospects.phone.invalid',
  none: 'prospects.phone.none',
  unknown: 'prospects.phone.unknown',
};
export const PHONE_CHECK_HELP: Record<PhoneCheck, MessageKey> = {
  confirmed: 'prospects.phoneHelp.confirmed',
  wrong_number: 'prospects.phoneHelp.wrongNumber',
  mobile: 'prospects.phoneHelp.mobile',
  landline: 'prospects.phoneHelp.landline',
  other: 'prospects.phoneHelp.other',
  invalid: 'prospects.phoneHelp.invalid',
  none: 'prospects.phoneHelp.none',
  unknown: 'prospects.phoneHelp.unknown',
};
export const PHONE_CHECK_TONE: Record<PhoneCheck, 'success' | 'warning' | 'error' | 'info' | 'neutral'> = {
  confirmed: 'success',
  wrong_number: 'error',
  mobile: 'info',
  landline: 'neutral',
  other: 'neutral',
  invalid: 'error',
  none: 'warning',
  unknown: 'neutral',
};

const STATUS_KEYS: Record<ProspectStatus, MessageKey> = {
  new: 'prospects.status.new',
  contacted: 'prospects.status.contacted',
  interested: 'prospects.status.interested',
  not_interested: 'prospects.status.notInterested',
  do_not_contact: 'prospects.status.doNotContact',
  converted: 'prospects.status.converted',
};
export const statusKey = (status: ProspectStatus): MessageKey => STATUS_KEYS[status];
export const STATUS_TONES: Record<ProspectStatus, 'success' | 'warning' | 'error' | 'info' | 'neutral'> = {
  new: 'info',
  contacted: 'neutral',
  interested: 'success',
  not_interested: 'neutral',
  do_not_contact: 'error',
  converted: 'success',
};

// M18-02: one prospect, worked one at a time.
export const CALL_OUTCOMES = ['no_answer', 'busy', 'call_back', 'interested', 'not_interested', 'do_not_contact', 'wrong_number'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const HAND_STATUSES = ['new', 'contacted', 'interested', 'not_interested', 'do_not_contact'] as const;
export const CONSENT_CHANNELS = ['email', 'whatsapp', 'sms', 'calls'] as const;
export const CONSENT_HOW = ['phone_call', 'in_person', 'email', 'whatsapp', 'written'] as const;

export type ProspectDetail = Omit<Prospect, 'place'> & {
  place: Place | null;
  phoneCheck: PhoneCheck;
  callCheck: { registries: { id: string; name: string }[]; mobile: boolean } | null;
  calls: { id: string; outcome: CallOutcome; note: string | null; registryChecked: boolean; by: string; at: string }[];
  invites: { id: string; form: { id: string; name: string }; by: string; at: string; usedAt: string | null; leadId: string | null }[];
  consentWording: Record<string, string>;
  canEdit: boolean;
};

const OUTCOME_KEYS: Record<CallOutcome, MessageKey> = {
  no_answer: 'prospects.call.outcome.noAnswer',
  busy: 'prospects.call.outcome.busy',
  call_back: 'prospects.call.outcome.callBack',
  interested: 'prospects.call.outcome.interested',
  not_interested: 'prospects.call.outcome.notInterested',
  do_not_contact: 'prospects.call.outcome.doNotContact',
  wrong_number: 'prospects.call.outcome.wrongNumber',
};
export const outcomeKey = (outcome: CallOutcome): MessageKey => OUTCOME_KEYS[outcome];

const CHANNEL_KEYS: Record<(typeof CONSENT_CHANNELS)[number], MessageKey> = {
  email: 'prospects.convert.channel.email',
  whatsapp: 'prospects.convert.channel.whatsapp',
  sms: 'prospects.convert.channel.sms',
  calls: 'prospects.convert.channel.calls',
};
export const channelKey = (channel: (typeof CONSENT_CHANNELS)[number]): MessageKey => CHANNEL_KEYS[channel];

const HOW_KEYS: Record<(typeof CONSENT_HOW)[number], MessageKey> = {
  phone_call: 'prospects.convert.how.phoneCall',
  in_person: 'prospects.convert.how.inPerson',
  email: 'prospects.convert.how.email',
  whatsapp: 'prospects.convert.how.whatsapp',
  written: 'prospects.convert.how.written',
};
export const howKey = (how: (typeof CONSENT_HOW)[number]): MessageKey => HOW_KEYS[how];
