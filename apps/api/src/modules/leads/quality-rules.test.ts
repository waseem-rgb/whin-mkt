// M18-06: the lead quality rules on their own (no database).
import { describe, expect, it } from 'vitest';
import { checkQuality, gradeOf, isJunkName, type QualityFacts } from './quality-rules.js';

const good: QualityFacts = { email: 'meera@iyerstores.in', phone: '+919876512345', name: 'Meera Iyer', country: 'IN', mailServer: true, repeatLead: false, earlierJunk: false, sameAddressLastHour: 1, needGiven: true, consentBasis: 'consent' };
const reasons = (facts: QualityFacts) => checkQuality(facts).checks.map((check) => `${check.id}:${check.result}:${check.reason}`);

describe('lead quality rules (M18-06)', () => {
  it('a complete, reachable lead is A', () => {
    expect(checkQuality(good)).toMatchObject({ grade: 'A', score: 100 });
  });

  it('grades by score', () => {
    expect([gradeOf(85), gradeOf(84), gradeOf(65), gradeOf(64), gradeOf(40), gradeOf(39)]).toEqual(['A', 'B', 'B', 'C', 'C', 'D']);
  });

  it('a throwaway email with no phone is D (nobody to reach)', () => {
    const outcome = checkQuality({ ...good, email: 'x@mailinator.com', phone: null });
    expect(outcome.grade).toBe('D');
    expect(reasons({ ...good, email: 'x@mailinator.com', phone: null })).toEqual(expect.arrayContaining(['email:fail:email_disposable', 'reachable:fail:unreachable']));
  });

  it('a domain with no mail server fails the email; a good phone keeps the lead reachable', () => {
    const outcome = checkQuality({ ...good, mailServer: false });
    expect(outcome.checks).toContainEqual({ id: 'email', result: 'fail', reason: 'email_no_mail_server' });
    expect(outcome.grade).toBe('C');
    expect(checkQuality({ ...good, mailServer: null }).checks).toContainEqual({ id: 'email', result: 'info', reason: 'email_not_checked' });
  });

  it('a bad or foreign phone', () => {
    expect(checkQuality({ ...good, phone: '+91123' }).checks).toContainEqual({ id: 'phone', result: 'fail', reason: 'phone_invalid' });
    expect(checkQuality({ ...good, phone: '+971501234567' }).checks).toContainEqual({ id: 'phone', result: 'warn', reason: 'phone_foreign' });
  });

  it('junk names', () => {
    for (const name of ['test', 'Test 1', 'asdf', 'aaaa', 'xxxx', 'N/A', '12345', 'qwerty', 'asdfgh']) expect(isJunkName(name), name).toBe(true);
    for (const name of ['Meera Iyer', 'Li', 'محمد علي', 'सुनीता राव', 'Anna-Lee']) expect(isJunkName(name), name).toBe(false);
    expect(checkQuality({ ...good, name: 'test' }).checks).toContainEqual({ id: 'name', result: 'fail', reason: 'name_junk' });
  });

  it('history and many leads from one address', () => {
    expect(checkQuality({ ...good, earlierJunk: true }).grade).toBe('D');
    expect(checkQuality({ ...good, repeatLead: true }).grade).toBe('B');
    expect(checkQuality({ ...good, sameAddressLastHour: 3 }).checks).toContainEqual({ id: 'address', result: 'warn', reason: 'several_from_address' });
    expect(checkQuality({ ...good, sameAddressLastHour: 6 }).grade).toBe('D');
  });

  it('no need given and no consent lower it only a little', () => {
    const outcome = checkQuality({ ...good, needGiven: false, consentBasis: 'service_reply_only' });
    expect(outcome).toMatchObject({ grade: 'A', score: 95 });
  });
});
