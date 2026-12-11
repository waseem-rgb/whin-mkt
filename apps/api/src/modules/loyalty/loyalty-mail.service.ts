// M15-02 member messages: emails to a member in their language (Arabic right to left), from the
// programme's brand through the email sending gate (sandbox, sending domain, suppression list and
// the Compliance guard decide). WD-209: messages about the member's own account (a reward code,
// points about to expire, a referral reward) are transactional; a tier change advertises benefits,
// so it is marketing: it needs email consent and carries the unsubscribe link (and the country's
// promotional rules apply). Each message is kept once per key (loyalty.messages): the key is claimed
// (status "pending") before anything is sent, so two runs at once never send the same email twice.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ChannelsService } from '../email/channels.service.js';
import { SendingGateService } from '../email/sending-gate.service.js';
import { SendsService } from '../email/sends.service.js';
import { PreferencesService } from '../privacy/preferences.service.js';
import { textIn } from './loyalty-rules.js';

export type LoyaltyMailKind = 'reward_issued' | 'points_expiring' | 'tier_changed' | 'referral_rewarded';
type Lang = 'en' | 'ar' | 'hi';

const TEXTS: Record<LoyaltyMailKind, Record<Lang, { subject: string; intro: string }>> = {
  reward_issued: {
    en: { subject: 'Your reward from {programme}', intro: 'Hello {name}, here is your reward: {reward}. {how}' },
    ar: { subject: 'مكافأتك من {programme}', intro: 'مرحبًا {name}، إليك مكافأتك: {reward}. {how}' },
    hi: { subject: '{programme} से आपका इनाम', intro: 'नमस्ते {name}, यह रहा आपका इनाम: {reward}। {how}' },
  },
  points_expiring: {
    en: { subject: 'Your points expire soon', intro: 'Hello {name}, {points} of your {programme} points expire on {date}. Use them before then.' },
    ar: { subject: 'نقاطك تنتهي قريبًا', intro: 'مرحبًا {name}، تنتهي صلاحية {points} من نقاطك في {programme} بتاريخ {date}. استخدمها قبل ذلك.' },
    hi: { subject: 'आपके पॉइंट जल्द ख़त्म होंगे', intro: 'नमस्ते {name}, आपके {programme} के {points} पॉइंट {date} को ख़त्म हो जाएँगे। उससे पहले उनका इस्तेमाल करें।' },
  },
  tier_changed: {
    en: { subject: 'You are now {tier}', intro: 'Hello {name}, you are now a {tier} member of {programme}. {benefits}' },
    ar: { subject: 'أصبحت الآن في فئة {tier}', intro: 'مرحبًا {name}، أصبحت الآن عضوًا في فئة {tier} في {programme}. {benefits}' },
    hi: { subject: 'अब आप {tier} हैं', intro: 'नमस्ते {name}, अब आप {programme} के {tier} सदस्य हैं। {benefits}' },
  },
  referral_rewarded: {
    en: { subject: 'Thanks for your referral', intro: 'Hello {name}, {points} points were added to your {programme} balance for a referral.' },
    ar: { subject: 'شكرًا على الإحالة', intro: 'مرحبًا {name}، أضيفت {points} نقطة إلى رصيدك في {programme} مقابل إحالة.' },
    hi: { subject: 'रेफ़रल के लिए धन्यवाद', intro: 'नमस्ते {name}, रेफ़रल के लिए आपके {programme} बैलेंस में {points} पॉइंट जोड़े गए।' },
  },
};

const HOW: Record<Lang, { code: string; creditNote: string; footer: string; marketingFooter: string; unsubscribe: string; balance: string }> = {
  en: { code: 'Your code is {code}, valid until {date}. Show it at the till or type it at checkout.', creditNote: 'It is credited to your account as credit note {code}.', footer: 'You get this email because you are a member of {programme} with {brand}. It is about your account only.', marketingFooter: 'You get this email because you are a member of {programme} and agreed to hear from {brand}.', unsubscribe: 'Unsubscribe', balance: 'Points balance' },
  ar: { code: 'رمزك هو {code}، صالح حتى {date}. اعرضه عند الدفع أو اكتبه عند إتمام الشراء.', creditNote: 'أضيف إلى حسابك كإشعار دائن رقم {code}.', footer: 'تصلك هذه الرسالة لأنك عضو في {programme} لدى {brand}. وهي تخص حسابك فقط.', marketingFooter: 'تصلك هذه الرسالة لأنك عضو في {programme} ووافقت على تلقي الرسائل من {brand}.', unsubscribe: 'إلغاء الاشتراك', balance: 'رصيد النقاط' },
  hi: { code: 'आपका कोड {code} है, {date} तक मान्य। इसे बिलिंग पर दिखाएँ या चेकआउट पर लिखें।', creditNote: 'यह आपके खाते में क्रेडिट नोट {code} के रूप में जमा किया गया है।', footer: 'आपको यह ईमेल इसलिए मिला क्योंकि आप {brand} के {programme} के सदस्य हैं। यह केवल आपके खाते के बारे में है।', marketingFooter: 'आपको यह ईमेल इसलिए मिला क्योंकि आप {programme} के सदस्य हैं और आपने {brand} से संदेश पाने की सहमति दी है।', unsubscribe: 'सदस्यता छोड़ें', balance: 'पॉइंट बैलेंस' },
};

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export type MailFacts = { reward?: Record<string, string>; code?: string; creditNote?: boolean; date?: string; points?: number; tier?: Record<string, string>; benefits?: Record<string, string> };

@Injectable()
export class LoyaltyMailService {
  private readonly logger = new Logger('LoyaltyMail');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SendingGateService) private readonly gate: SendingGateService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(SendsService) private readonly sends: SendsService,
    @Inject(PreferencesService) private readonly preferences: PreferencesService,
  ) {}

  /** Sends one message once per key. Never throws (what it reports stands either way). */
  async send(tenantId: string, memberId: string, kind: LoyaltyMailKind, key: string, facts: MailFacts, now = new Date()): Promise<'sent' | 'blocked' | 'failed' | 'already'> {
    let claimed = false;
    try {
      claimed = await this.claim(tenantId, memberId, kind, key);
      if (!claimed) return 'already';
      return await this.sendOrThrow(tenantId, memberId, kind, key, facts, now);
    } catch (error) {
      this.logger.warn(`Loyalty email failed: ${(error as Error).message.split('\n')[0]}`);
      if (claimed) await this.log(tenantId, memberId, kind, key, 'failed', [{ code: 'loyalty_email_failed' }], null).catch(() => {});
      return 'failed';
    }
  }

  private async sendOrThrow(tenantId: string, memberId: string, kind: LoyaltyMailKind, key: string, facts: MailFacts, now: Date) {
    const setup = await this.database.inTenant(tenantId, async (client) => {
      const row = (
        await client.query<{ contact_id: string; email: string | null; first_name: string | null; display_name: string; language: Lang; brand_id: string; brand_name: string; name: Record<string, string>; balance: number }>(
          `SELECT m.contact_id, c.email, c.first_name, c.display_name, c.language, p.brand_id, b.name AS brand_name, p.name,
                  (SELECT coalesce(sum(points), 0)::int FROM loyalty.ledger l WHERE l.member_id = m.id) AS balance
             FROM loyalty.members m JOIN contacts.contacts c ON c.id = m.contact_id JOIN loyalty.programmes p ON true JOIN tenant.brands b ON b.id = p.brand_id
            WHERE m.id = $1 AND c.erased_at IS NULL`,
          [memberId],
        )
      ).rows[0];
      if (!row) return null;
      const domain = (await client.query<{ domain: string }>(`SELECT domain FROM email.sending_domains WHERE brand_id = $1 ORDER BY (status = 'verified') DESC, domain LIMIT 1`, [row.brand_id])).rows[0]?.domain ?? null;
      return { row, domain, config: await this.channels.configRow(client, row.brand_id) };
    });
    if (!setup?.row.email) {
      await this.log(tenantId, memberId, kind, key, 'blocked', [{ code: 'loyalty_no_email' }], null);
      return 'blocked' as const;
    }
    const { row, domain, config } = setup;
    if (!domain || !config) {
      await this.log(tenantId, memberId, kind, key, 'blocked', [{ code: 'email_no_domain' }], null);
      return 'blocked' as const;
    }
    const from = `rewards@${domain}`;
    const marketing = kind === 'tier_changed';
    const decision = await this.gate.check(tenantId, { brandId: row.brand_id, from, recipients: [{ email: row.email!, contactId: row.contact_id }], category: marketing ? 'promotional' : 'transactional', hasUnsubscribeLink: marketing }, row.language, now);
    const verdict = decision.recipients[0];
    if (!decision.allowed || !verdict?.allowed) {
      const reasons = [...decision.reasons, ...(verdict?.reasons ?? [])].map((reason) => ({ code: reason.code, ...(reason.message ? { message: reason.message } : {}) }));
      await this.log(tenantId, memberId, kind, key, 'blocked', reasons, null);
      return 'blocked' as const;
    }
    // M20 fix round 1: the Send Governor's place is released unless the email went out.
    const admitted = verdict.governorRef ?? null;
    let sent = false;
    try {
      const headers = marketing ? await this.preferences.headersFor(tenantId, row.contact_id, row.brand_id) : null;
      const email = compose(kind, row.language, { name: row.first_name || row.display_name.split(' ')[0] || '', programme: textIn(row.name, row.language), brand: row.brand_name, balance: row.balance }, facts, headers ? headers['List-Unsubscribe'].replace(/^<|>$/g, '') : null);
      const answer = await this.sends.deliver(config, {
        ...(headers ? { headers: { 'List-Unsubscribe': headers['List-Unsubscribe'], 'List-Unsubscribe-Post': headers['List-Unsubscribe-Post'] } } : {}),
        from: { email: from, name: row.brand_name },
        to: { email: row.email!, name: row.display_name },
        subject: email.subject,
        html: email.html,
        text: email.text,
        metadata: { whin_loyalty_member: memberId },
      });
      sent = !answer.failure;
      const status = answer.failure ? ('failed' as const) : ('sent' as const);
      await this.log(tenantId, memberId, kind, key, status, answer.failure ? [{ code: answer.failure }] : [], answer.messageId);
      return status;
    } finally {
      if (!sent) await this.gate.release(tenantId, admitted);
    }
  }

  /** Claims the key (a "pending" row); false when it was claimed before. */
  private async claim(tenantId: string, memberId: string, kind: LoyaltyMailKind, key: string): Promise<boolean> {
    return this.database.inTenant(tenantId, async (client) =>
      Boolean((await client.query(`INSERT INTO loyalty.messages (member_id, kind, key, status) VALUES ($1, $2, $3, 'pending') ON CONFLICT (tenant_id, key) DO NOTHING`, [memberId, kind, key.slice(0, 200)])).rowCount),
    );
  }

  /** What became of a claimed message. */
  private async log(tenantId: string, _memberId: string, _kind: LoyaltyMailKind, key: string, status: string, reasons: unknown[], messageId: string | null) {
    await this.database.inTenant(tenantId, (client) =>
      client.query(`UPDATE loyalty.messages SET status = $2, reasons = $3, provider_message_id = $4 WHERE key = $1 AND status = 'pending'`, [key.slice(0, 200), status, JSON.stringify(reasons), messageId?.slice(0, 300) ?? null]),
    );
  }
}

/** The email in the member's language (exported for tests). */
export function compose(kind: LoyaltyMailKind, language: Lang, who: { name: string; programme: string; brand: string; balance: number }, facts: MailFacts, unsubscribeUrl: string | null) {
  const words = HOW[language];
  const how = facts.code ? (facts.creditNote ? words.creditNote : words.code).replaceAll('{code}', facts.code).replaceAll('{date}', facts.date ?? '') : '';
  const fill = (text: string) =>
    text
      .replaceAll('{name}', who.name)
      .replaceAll('{programme}', who.programme)
      .replaceAll('{brand}', who.brand)
      .replaceAll('{reward}', textIn(facts.reward, language))
      .replaceAll('{how}', how)
      .replaceAll('{points}', String(facts.points ?? ''))
      .replaceAll('{date}', facts.date ?? '')
      .replaceAll('{tier}', textIn(facts.tier, language))
      .replaceAll('{benefits}', textIn(facts.benefits, language));
  const texts = TEXTS[kind][language];
  const marketing = kind === 'tier_changed';
  const footer = fill(marketing ? words.marketingFooter : words.footer);
  const dir = language === 'ar' ? 'rtl' : 'ltr';
  const html = `<div dir="${dir}" lang="${language}" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2a37;max-width:560px">
<p style="color:#5b6472;margin:0">${escape(who.brand)} · ${escape(who.programme)}</p>
<p>${escape(fill(texts.intro))}</p>
${facts.code ? `<p dir="ltr" style="font-family:monospace;font-size:18px;letter-spacing:1px"><strong>${escape(facts.code)}</strong></p>` : ''}
<p><strong>${escape(words.balance)}:</strong> <bdi>${who.balance}</bdi></p>
<p style="color:#5b6472;font-size:13px">${escape(footer)}${marketing && unsubscribeUrl ? ` <a href="${escape(unsubscribeUrl)}" style="color:#0b2545">${escape(words.unsubscribe)}</a>` : ''}</p></div>`;
  const text = [`${who.brand} · ${who.programme}`, '', fill(texts.intro), ...(facts.code ? ['', facts.code] : []), '', `${words.balance}: ${who.balance}`, '', `${footer}${marketing && unsubscribeUrl ? ` ${words.unsubscribe}: ${unsubscribeUrl}` : ''}`].join('\n');
  return { subject: fill(texts.subject).slice(0, 300), html, text };
}
