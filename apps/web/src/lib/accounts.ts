// M21-05: B2B accounts (Audience › Accounts).
import type { MessageKey } from '@/i18n/catalogue';

export const SIZE_BANDS = ['1_10', '11_50', '51_200', '201_1000', '1001_5000', '5001_plus'] as const;
export type SizeBand = (typeof SIZE_BANDS)[number];
export const COMMITTEE_ROLES = ['decision_maker', 'champion', 'influencer', 'user', 'blocker', 'unknown'] as const;
export type CommitteeRole = (typeof COMMITTEE_ROLES)[number];
export type ScoreReason = { code: 'lead_scores' | 'engagement' | 'committee' | 'engaged_people'; points: number; max: number; value: number };

export type Account = {
  id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  sizeBand: SizeBand | null;
  country: string | null;
  owner: { id: string; name: string } | null;
  score: number;
  reasons: ScoreReason[];
  scoredAt: string | null;
  memberCount: number;
  status: 'active' | 'archived';
  createdAt: string;
  createdBy: string | null;
};
export type AccountMember = { contactId: string; displayName: string; email: string | null; role: CommitteeRole; linkedVia: 'domain' | 'hand'; addedAt: string; leadScore: number | null; lastActivityAt: string | null };
export type AccountDetail = Account & {
  members: AccountMember[];
  hiddenMembers: number;
  committee: { role: CommitteeRole; count: number }[];
  missingRoles: CommitteeRole[];
  activity: { contactId: string; displayName: string; type: string; occurredAt: string; summary: Record<string, string> }[];
  canEdit: boolean;
};
export type AccountSuggestion = { domain: string; contacts: number; examples: string[] };

export const SIZE_KEYS: Record<SizeBand, MessageKey> = {
  '1_10': 'accounts.size.s1to10',
  '11_50': 'accounts.size.s11to50',
  '51_200': 'accounts.size.s51to200',
  '201_1000': 'accounts.size.s201to1000',
  '1001_5000': 'accounts.size.s1001to5000',
  '5001_plus': 'accounts.size.s5001plus',
};
export const ROLE_KEYS: Record<CommitteeRole, MessageKey> = {
  decision_maker: 'accounts.role.decisionMaker',
  champion: 'accounts.role.champion',
  influencer: 'accounts.role.influencer',
  user: 'accounts.role.user',
  blocker: 'accounts.role.blocker',
  unknown: 'accounts.role.unknown',
};
export const REASON_KEYS: Record<ScoreReason['code'], MessageKey> = {
  lead_scores: 'accounts.reason.leadScores',
  engagement: 'accounts.reason.engagement',
  committee: 'accounts.reason.committee',
  engaged_people: 'accounts.reason.engagedPeople',
};
