// M18-06 (WD-234): the lead quality check. Pure rules: the facts about one lead in, a list of
// checks (each pass / warn / fail / info with a reason code), a score 0–100 and a grade A–D out.
// Nothing here calls anyone: the service gathers the facts (a DNS lookup for the mail server, the
// lead's history in our own database) and stores the result on the lead.
import { parsePhoneNumberFromString } from 'libphonenumber-js';

export const QUALITY_GRADES = ['A', 'B', 'C', 'D'] as const;
export type QualityGrade = (typeof QUALITY_GRADES)[number];
export type CheckResult = 'pass' | 'warn' | 'fail' | 'info';
export type QualityCheck = { id: string; result: CheckResult; reason: string };
export type QualityOutcome = { grade: QualityGrade; score: number; checks: QualityCheck[] };

export type QualityFacts = {
  email: string | null;
  phone: string | null;
  name: string | null;
  /** The company's country (IN, AE…): a number from elsewhere is a warning, not a failure. */
  country: string;
  /** true: the domain has a mail server; false: it has none; null: not looked up (or the lookup failed). */
  mailServer: boolean | null;
  /** Another lead of this contact and brand in the last 30 days. */
  repeatLead: boolean;
  /** An earlier lead of this contact was marked Junk. */
  earlierJunk: boolean;
  /** Leads from the same address (public forms) in the last hour, this one included. */
  sameAddressLastHour: number;
  /** The person said what they need (need or message). */
  needGiven: boolean;
  consentBasis: string;
};

/**
 * Throwaway (disposable) email domains: a short built-in list of the most used services. A lead
 * from one of them cannot be reached later and is often a fake.
 */
export const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamailblock.com', 'sharklasers.com', 'grr.la', '10minutemail.com', '10minutemail.net',
  'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'tempmail.net', 'tempmailo.com', 'tempail.com', 'throwawaymail.com', 'yopmail.com', 'yopmail.net', 'yopmail.fr',
  'trashmail.com', 'trashmail.de', 'getnada.com', 'nada.email', 'dispostable.com', 'maildrop.cc', 'mailnesia.com', 'mintemail.com', 'mohmal.com', 'emailondeck.com',
  'fakeinbox.com', 'fakemail.net', 'spamgourmet.com', 'mailcatch.com', 'mytemp.email', 'tempinbox.com', 'burnermail.io', 'moakt.com', 'tmail.ws', 'tmpmail.org',
  'tmpmail.net', 'emailfake.com', 'luxusmail.org', 'mail.tm', 'mail.gw', 'inboxkitten.com', 'spambox.us', 'discard.email', 'harakirimail.com', 'mailpoof.com',
  'getairmail.com', 'anonaddy.me', 'byom.de', 'trbvm.com', 'cuvox.de', 'dayrep.com', 'einrot.com', 'fleckens.hu', 'gustr.com', 'jourrapide.com', 'rhyta.com',
  'superrito.com', 'teleworm.us', 'armyspy.com', 'emltmp.com', 'linshiyouxiang.net', 'mvrht.net', 'owlymail.com', 'mailsac.com', 'tempr.email', 'vomoto.com',
]);

/** Big mail services that certainly have mail servers: no lookup needed. */
export const KNOWN_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com',
  'rediffmail.com', 'zoho.com', 'zohomail.in', 'proton.me', 'protonmail.com', 'gmx.com', 'mail.com', 'yandex.com',
]);

export function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf('@') + 1).toLowerCase();
}

/** A made-up name: test, asdf, xxx, one letter repeated, only digits or signs. */
export function isJunkName(name: string): boolean {
  const plain = name.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!plain) return false;
  const letters = plain.replace(/[^\p{L}]/gu, '');
  if (letters.length < 2) return true;
  if (/^(test|testing|tester|asdf|asd|qwerty|xxx+|abc|abcd|aaa+|na|n\/a|none|null|undefined|fake|sample|demo|no name|noname|dummy)( ?\d*)?$/.test(plain)) return true;
  if (/(.)\1{3,}/u.test(letters)) return true;
  if (/^(asdf|qwer|zxcv|hjkl|sdfg)/.test(letters)) return true;
  return false;
}

const WEIGHT: Record<CheckResult, number> = { pass: 0, info: 0, warn: 16, fail: 40 };

export function gradeOf(score: number): QualityGrade {
  return score >= 85 ? 'A' : score >= 65 ? 'B' : score >= 40 ? 'C' : 'D';
}

export function checkQuality(facts: QualityFacts): QualityOutcome {
  const checks: QualityCheck[] = [];
  const add = (id: string, result: CheckResult, reason: string) => checks.push({ id, result, reason });

  let emailUsable = false;
  if (!facts.email) add('email', 'info', 'email_none');
  else if (DISPOSABLE_DOMAINS.has(emailDomain(facts.email))) add('email', 'fail', 'email_disposable');
  else if (facts.mailServer === false) add('email', 'fail', 'email_no_mail_server');
  else {
    emailUsable = true;
    add('email', facts.mailServer === null ? 'info' : 'pass', facts.mailServer === null ? 'email_not_checked' : 'email_ok');
  }

  let phoneUsable = false;
  if (!facts.phone) add('phone', 'info', 'phone_none');
  else {
    const parsed = parsePhoneNumberFromString(facts.phone, facts.country as never);
    if (!parsed || !parsed.isValid()) add('phone', 'fail', 'phone_invalid');
    else {
      phoneUsable = true;
      if (parsed.country && parsed.country !== facts.country) add('phone', 'warn', 'phone_foreign');
      else add('phone', 'pass', 'phone_ok');
    }
  }
  // Neither an email nor a phone we can use: nobody to talk to.
  const unreachable = !emailUsable && !phoneUsable;
  if (unreachable) add('reachable', 'fail', 'unreachable');

  if (!facts.name?.trim()) add('name', 'warn', 'name_missing');
  else if (isJunkName(facts.name)) add('name', 'fail', 'name_junk');
  else add('name', 'pass', 'name_ok');

  if (facts.earlierJunk) add('history', 'fail', 'earlier_junk');
  else if (facts.repeatLead) add('history', 'warn', 'repeat_lead');
  else add('history', 'pass', 'history_ok');

  if (facts.sameAddressLastHour >= 5) add('address', 'fail', 'many_from_address');
  else if (facts.sameAddressLastHour >= 3) add('address', 'warn', 'several_from_address');

  add('need', facts.needGiven ? 'pass' : 'info', facts.needGiven ? 'need_given' : 'need_missing');
  add('consent', facts.consentBasis === 'consent' ? 'pass' : 'info', facts.consentBasis === 'consent' ? 'consent_given' : facts.consentBasis === 'none' ? 'no_marketing' : 'reply_only');

  let score = 100 - checks.reduce((sum, check) => sum + WEIGHT[check.result], 0) - (facts.needGiven ? 0 : 5);
  // These alone make a lead doubtful whatever else is fine.
  if (unreachable || facts.earlierJunk || facts.sameAddressLastHour >= 5) score = Math.min(score, 30);
  score = Math.max(0, Math.min(100, score));
  return { grade: gradeOf(score), score, checks };
}
