import { describe, expect, it } from 'vitest';
import { actionsFor, approveBlocker, type RulePerson, type RuleRequest } from './inbox-rules.js';
import { formatMoney, reasonText, SHARED_REASONS } from './reason-texts.js';

const request: RuleRequest = { status: 'awaiting_approval', requesterType: 'user', requesterId: 'arjun', audienceSize: 8000, spend: '20000' };
const manager: RulePerson = {
  userId: 'kavya',
  permissions: ['approvals:decide', 'campaigns:approve'],
  limit: { maxAudience: 50000, maxSpend: '100000', currency: 'INR' },
};

describe('Inbox rules (M00-08)', () => {
  it('a decider within limits may approve, send back and reject; not withdraw', () => {
    expect(actionsFor(request, manager, 'campaigns:approve')).toEqual({ approve: true, sendBack: true, reject: true, resubmit: false, withdraw: false });
  });

  it('own request: nothing to decide; the requester may withdraw', () => {
    const own = { ...manager, userId: 'arjun' };
    expect(approveBlocker(request, own, 'campaigns:approve')).toBe('own_request');
    expect(actionsFor(request, own, 'campaigns:approve')).toEqual({ approve: false, sendBack: false, reject: false, resubmit: false, withdraw: true });
  });

  it('an agent proposing for the decider is not their own request', () => {
    expect(approveBlocker({ ...request, requesterType: 'agent', requesterId: 'kavya' }, manager, 'campaigns:approve')).toBeNull();
  });

  it('over the decider’s limit: no approve, but send back and reject', () => {
    const big = { ...request, audienceSize: 50001 };
    expect(approveBlocker(big, manager, 'campaigns:approve')).toBe('over_limit');
    expect(actionsFor(big, manager, 'campaigns:approve')).toMatchObject({ approve: false, sendBack: true, reject: true });
    expect(approveBlocker({ ...request, spend: '100000.01' }, manager, 'campaigns:approve')).toBe('over_limit');
    expect(approveBlocker(big, { ...manager, limit: { maxAudience: null, maxSpend: null, currency: 'INR' } }, 'campaigns:approve')).toBeNull();
  });

  it('without the type’s permission or approvals:decide: not allowed; when not awaiting: not awaiting', () => {
    expect(approveBlocker(request, manager, 'budget:approve')).toBe('not_allowed');
    expect(approveBlocker(request, { ...manager, permissions: ['campaigns:approve'] }, 'campaigns:approve')).toBe('not_allowed');
    expect(approveBlocker({ ...request, status: 'approved' }, manager, 'campaigns:approve')).toBe('not_awaiting');
    expect(actionsFor({ ...request, status: 'sent_back' }, { ...manager, userId: 'arjun' }, 'campaigns:approve')).toMatchObject({ resubmit: true, withdraw: true });
  });

  it('reason texts fill in numbers and money in the company’s grouping', () => {
    expect(reasonText({ code: 'audience_over_limit', params: { audience: 1234567, limit: 5000 } }, SHARED_REASONS, 'en', 'lakh')).toBe(
      'Reaches 12,34,567 people: over the requester’s audience limit of 5,000.',
    );
    expect(reasonText({ code: 'spend_over_limit', params: { spend: { amount: '1234567.5', currency: 'AED' }, limit: { amount: '5000', currency: 'AED' } } }, SHARED_REASONS, 'en', 'international')).toBe(
      'Commits AED 1,234,567.50: over the requester’s spend limit of AED 5,000.',
    );
    expect(reasonText({ code: 'unknown_code' }, SHARED_REASONS, 'hi', 'lakh')).toBe('unknown_code');
    expect(formatMoney('10', 'INR', 'lakh')).toBe('INR 10');
  });
});
