// M21-03: the identity graph's shapes (Audience › Possible matches, the Identity card).
import type { MessageKey } from '@/i18n/catalogue';

export type SignalCode = 'same_phone' | 'same_email' | 'similar_email' | 'same_name' | 'similar_name' | 'company_domain_name' | 'same_city' | 'shared_device' | 'same_network';
export type Signal = { code: SignalCode; points: number };
export type MatchPerson = { id: string; displayName: string; email: string | null; phone: string | null; city: string | null; createdAt: string; source: string };
export type MatchSuggestion = { id: string; score: number; signals: Signal[]; status: string; foundBy: 'event' | 'nightly' | 'scan'; a: MatchPerson; b: MatchPerson; createdAt: string; updatedAt: string };
export type MatchesPage = { items: MatchSuggestion[]; threshold: number; canDecide: boolean; lastScanAt: string | null };

export type IdentifierKind = 'email' | 'phone' | 'whatsapp' | 'crm_id' | 'user_id' | 'anonymous_id' | 'device_id' | 'website_visitor';
export type IdentifierView = { kind: IdentifierKind; value: string; where: string | null; firstSeenAt: string | null; lastSeenAt: string | null; linkedVia: string | null };
export type LinkedProfile = { id: string; displayName: string; email: string | null; phone: string | null; relation: 'merged_into_this' | 'possible_match'; score: number | null; masked: boolean };
export type IdentityCard = { identifiers: IdentifierView[]; linked: LinkedProfile[]; threshold: number };

export const SIGNAL_KEYS: Record<SignalCode, MessageKey> = {
  same_phone: 'identity.signal.samePhone',
  same_email: 'identity.signal.sameEmail',
  similar_email: 'identity.signal.similarEmail',
  same_name: 'identity.signal.sameName',
  similar_name: 'identity.signal.similarName',
  company_domain_name: 'identity.signal.companyDomainName',
  same_city: 'identity.signal.sameCity',
  shared_device: 'identity.signal.sharedDevice',
  same_network: 'identity.signal.sameNetwork',
};

export const IDENTIFIER_KEYS: Record<IdentifierKind, MessageKey> = {
  email: 'identity.kind.email',
  phone: 'identity.kind.phone',
  whatsapp: 'identity.kind.whatsapp',
  crm_id: 'identity.kind.crmId',
  user_id: 'identity.kind.userId',
  anonymous_id: 'identity.kind.anonymousId',
  device_id: 'identity.kind.deviceId',
  website_visitor: 'identity.kind.websiteVisitor',
};

export const FOUND_BY_KEYS: Record<MatchSuggestion['foundBy'], MessageKey> = {
  event: 'identity.foundBy.event',
  nightly: 'identity.foundBy.nightly',
  scan: 'identity.foundBy.scan',
};

// M21-04: a contact's merges (as survivor or as the merged person) and undo.
export type MergeOrigin = 'manual' | 'duplicates' | 'match_suggestion';
export type MergeView = {
  id: string;
  role: 'survivor' | 'merged';
  other: { id: string; name: string };
  origin: MergeOrigin;
  status: 'active' | 'undone';
  mergedAt: string;
  mergedBy: string | null;
  undoneAt: string | null;
  undoneBy: string | null;
  moved: { events: number; visitors: number; identifiers: number; lists: number; consentCopied: number };
  keptChanges: string[];
  undoBlockedBy: string | null;
  canUndo: boolean;
};

export const ORIGIN_KEYS: Record<MergeOrigin, MessageKey> = {
  manual: 'identity.merges.origin.manual',
  duplicates: 'identity.merges.origin.duplicates',
  match_suggestion: 'identity.merges.origin.matchSuggestion',
};

/** The contact fields an unmerge may keep (changed since the merge). */
export const FIELD_KEYS: Record<string, MessageKey> = {
  firstName: 'identity.field.firstName',
  lastName: 'identity.field.lastName',
  displayName: 'identity.field.displayName',
  email: 'identity.field.email',
  phone: 'identity.field.phone',
  whatsapp: 'identity.field.whatsapp',
  language: 'identity.field.language',
  city: 'identity.field.city',
  country: 'identity.field.country',
  companyName: 'identity.field.companyName',
  source: 'identity.field.source',
  ownerId: 'identity.field.owner',
  tags: 'identity.field.tags',
  brandIds: 'identity.field.brands',
  custom: 'identity.field.custom',
};
