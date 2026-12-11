// M21-05: B2B accounts — pure rules. Domains (never free mail), the buying committee and the account
// score 0–100 with its reasons (WD-254).
import { FREE_MAIL_DOMAINS, isCompanyDomain } from './identity-rules.js';

export const SIZE_BANDS = ['1_10', '11_50', '51_200', '201_1000', '1001_5000', '5001_plus'] as const;
export type SizeBand = (typeof SIZE_BANDS)[number];
export const COMMITTEE_ROLES = ['decision_maker', 'champion', 'influencer', 'user', 'blocker', 'unknown'] as const;
export type CommitteeRole = (typeof COMMITTEE_ROLES)[number];
/** The roles a complete buying committee has (a blocker is known but not "needed"). */
export const KEY_ROLES: readonly CommitteeRole[] = ['decision_maker', 'champion', 'influencer', 'user'];

/** Timeline events that count as engagement (the person did something). */
export const ENGAGED_TYPES = [
  'message_opened', 'message_clicked', 'page_visit', 'page_view', 'site_event', 'form_submitted', 'purchase', 'event_registered', 'event_attended',
  'event_checked_in', 'survey_answered', 'lead_received',
] as const;

export const ENGAGEMENT_DAYS = 30;

/** The parts of the score and their most points (total 100). */
export const SCORE_PARTS = { lead_scores: 35, engagement: 30, committee: 20, engaged_people: 15 } as const;
export type ScorePart = keyof typeof SCORE_PARTS;
export type ScoreReason = { code: ScorePart; points: number; max: number; value: number };

/** "https://www.Acme.in/about" → "acme.in". Null when it is not a domain. */
export function normaliseDomain(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  let text = input.trim().toLowerCase();
  if (!text) return null;
  text = text.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#:]/)[0] ?? '';
  if (text.includes('@')) text = text.slice(text.lastIndexOf('@') + 1);
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(text) && text.length <= 200 ? text : null;
}

/** A domain an account may have: not free mail (gmail.com and the like never make an account). */
export function accountDomainAllowed(domain: string): boolean {
  return !FREE_MAIL_DOMAINS.has(domain) && isCompanyDomain(domain);
}

export type AccountFacts = {
  /** Each member's best lead score (0–100), members without one left out. */
  leadScores: number[];
  /** Engagement events of all members in the last 30 days. */
  engagementEvents: number;
  /** Members with at least one engagement event in the last 30 days. */
  engagedPeople: number;
  /** The members' committee roles. */
  roles: CommitteeRole[];
};

/**
 * The account score: members' lead scores (average, up to 35), engagement in the last 30 days
 * (20 events or more: 30), committee coverage (the four key roles: 20) and engaged people (5 or
 * more: 15). Every part is kept as a reason.
 */
export function scoreAccount(facts: AccountFacts): { score: number; reasons: ScoreReason[] } {
  const average = facts.leadScores.length ? facts.leadScores.reduce((sum, value) => sum + Math.min(Math.max(value, 0), 100), 0) / facts.leadScores.length : 0;
  const covered = KEY_ROLES.filter((role) => facts.roles.includes(role)).length;
  const reasons: ScoreReason[] = [
    { code: 'lead_scores', max: SCORE_PARTS.lead_scores, value: Math.round(average), points: Math.round((average / 100) * SCORE_PARTS.lead_scores) },
    { code: 'engagement', max: SCORE_PARTS.engagement, value: facts.engagementEvents, points: Math.round((Math.min(facts.engagementEvents, 20) / 20) * SCORE_PARTS.engagement) },
    { code: 'committee', max: SCORE_PARTS.committee, value: covered, points: Math.round((covered / KEY_ROLES.length) * SCORE_PARTS.committee) },
    { code: 'engaged_people', max: SCORE_PARTS.engaged_people, value: facts.engagedPeople, points: Math.round((Math.min(facts.engagedPeople, 5) / 5) * SCORE_PARTS.engaged_people) },
  ];
  return { score: Math.min(100, reasons.reduce((sum, reason) => sum + reason.points, 0)), reasons };
}

/** Key roles nobody in the committee has yet. */
export function missingRoles(roles: readonly CommitteeRole[]): CommitteeRole[] {
  return KEY_ROLES.filter((role) => !roles.includes(role));
}
