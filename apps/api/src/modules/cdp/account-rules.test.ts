// M21-05: account rules — domains (never free mail), the score and its reasons, missing roles.
import { describe, expect, it } from 'vitest';
import { accountDomainAllowed, missingRoles, normaliseDomain, scoreAccount } from './account-rules.js';

describe('M21-05 account rules', () => {
  it('normalises domains and refuses free mail', () => {
    expect(normaliseDomain('https://www.Acme.in/about?x=1')).toBe('acme.in');
    expect(normaliseDomain('ravi@Acme.co.in')).toBe('acme.co.in');
    expect(normaliseDomain('not a domain')).toBeNull();
    expect(normaliseDomain(42)).toBeNull();
    expect(accountDomainAllowed('acme.in')).toBe(true);
    expect(accountDomainAllowed('gmail.com')).toBe(false);
    expect(accountDomainAllowed('outlook.com')).toBe(false);
  });

  it('scores 0–100 from lead scores, engagement, committee and engaged people, with reasons', () => {
    expect(scoreAccount({ leadScores: [], engagementEvents: 0, engagedPeople: 0, roles: [] }).score).toBe(0);
    const full = scoreAccount({ leadScores: [100, 100], engagementEvents: 40, engagedPeople: 9, roles: ['decision_maker', 'champion', 'influencer', 'user'] });
    expect(full.score).toBe(100);
    const some = scoreAccount({ leadScores: [60, 20], engagementEvents: 5, engagedPeople: 2, roles: ['decision_maker', 'blocker'] });
    expect(some.reasons).toEqual([
      { code: 'lead_scores', max: 35, value: 40, points: 14 },
      { code: 'engagement', max: 30, value: 5, points: 8 },
      { code: 'committee', max: 20, value: 1, points: 5 },
      { code: 'engaged_people', max: 15, value: 2, points: 6 },
    ]);
    expect(some.score).toBe(33);
    expect(missingRoles(['decision_maker', 'blocker'])).toEqual(['champion', 'influencer', 'user']);
  });
});
