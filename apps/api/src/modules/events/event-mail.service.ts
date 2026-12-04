// M14-01, M14-03: the emails a registrant gets (registered with the ticket QR, waitlisted, moved up
// from the waitlist, cancelled, the event changed, the event cancelled), in the registrant's
// language (Arabic right to left). They are transactional emails about the person's own
// registration: they go from the brand's own email set-up through the email sending gate, so the
// sandbox, the sending domain, the suppression list and the Compliance guard (category
// "transactional") decide, exactly as for every other email (WD-190). The calendar invite (.ics,
// METHOD:REQUEST / CANCEL) and the QR picture travel as attachments where the provider takes them
// (mock and SMTP today); every email also links to the ticket page, which has both.
// What happened is kept per registration (events.messages) and shown on the event's screen.
import { Inject, Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import type { ContactLanguage } from '../contacts/contact-input.js';
import { ChannelsService } from '../email/channels.service.js';
import { SendingGateService } from '../email/sending-gate.service.js';
import { SendsService } from '../email/sends.service.js';
import type { EmailAttachment } from '../email/providers/types.js';
import { qrSvg } from '../tracking/qr-svg.js';
import { type AttendMode, calendarLinks, codeGroups, type EventType, inviteIcs, inviteUid, manageToken, qrPayload, textOf, ticketCode } from './event-rules.js';

export type EventMailKind = 'confirmed' | 'waitlisted' | 'promoted' | 'cancelled' | 'updated' | 'event_cancelled' | 'reminder_link';

type Texts = { subject: string; intro: string };
const TEXTS: Record<EventMailKind, Record<ContactLanguage, Texts>> = {
  confirmed: {
    en: { subject: 'You are registered: {event}', intro: 'Thank you for registering, {name}. Your place is confirmed. Show the QR code below at the entrance.' },
    ar: { subject: 'تم تسجيلك: {event}', intro: 'شكرًا لتسجيلك يا {name}. تم تأكيد مكانك. اعرض رمز QR أدناه عند المدخل.' },
    hi: { subject: 'आपका रजिस्ट्रेशन हो गया: {event}', intro: 'रजिस्टर करने के लिए धन्यवाद, {name}। आपकी जगह पक्की है। प्रवेश पर नीचे दिया QR कोड दिखाएँ।' },
  },
  waitlisted: {
    en: { subject: 'You are on the waitlist: {event}', intro: 'Thank you, {name}. The event is full, so you are on the waitlist. If a place opens up we give it to you automatically and email you your ticket.' },
    ar: { subject: 'أنت على قائمة الانتظار: {event}', intro: 'شكرًا يا {name}. الفعالية مكتملة، لذلك أنت على قائمة الانتظار. إذا توفر مكان سنمنحه لك تلقائيًا ونرسل إليك تذكرتك بالبريد.' },
    hi: { subject: 'आप प्रतीक्षा सूची में हैं: {event}', intro: 'धन्यवाद, {name}। इवेंट भर गया है, इसलिए आप प्रतीक्षा सूची में हैं। जगह खाली होते ही वह अपने-आप आपको मिलेगी और हम आपको टिकट ईमेल करेंगे।' },
  },
  promoted: {
    en: { subject: 'A place opened up: {event}', intro: 'Good news, {name}: a place opened up and it is yours. Your place is confirmed. Show the QR code below at the entrance.' },
    ar: { subject: 'توفر مكان: {event}', intro: 'خبر سار يا {name}: توفر مكان وأصبح لك. تم تأكيد مكانك. اعرض رمز QR أدناه عند المدخل.' },
    hi: { subject: 'जगह खाली हुई: {event}', intro: 'अच्छी ख़बर, {name}: एक जगह खाली हुई और वह आपकी है। आपकी जगह पक्की है। प्रवेश पर नीचे दिया QR कोड दिखाएँ।' },
  },
  cancelled: {
    en: { subject: 'Your registration is cancelled: {event}', intro: 'Hello {name}, your registration is cancelled as you asked. Your place goes to the next person on the waitlist.' },
    ar: { subject: 'تم إلغاء تسجيلك: {event}', intro: 'مرحبًا {name}، تم إلغاء تسجيلك كما طلبت. سيذهب مكانك إلى الشخص التالي في قائمة الانتظار.' },
    hi: { subject: 'आपका रजिस्ट्रेशन रद्द हो गया: {event}', intro: 'नमस्ते {name}, आपके कहे अनुसार आपका रजिस्ट्रेशन रद्द कर दिया गया है। आपकी जगह प्रतीक्षा सूची के अगले व्यक्ति को मिलेगी।' },
  },
  updated: {
    en: { subject: 'Event changed: {event}', intro: 'Hello {name}, the time or place of the event changed. Here are the new details; your calendar entry is updated with this email.' },
    ar: { subject: 'تغيير في الفعالية: {event}', intro: 'مرحبًا {name}، تغيّر موعد الفعالية أو مكانها. إليك التفاصيل الجديدة؛ يتم تحديث موعدك في التقويم بهذه الرسالة.' },
    hi: { subject: 'इवेंट में बदलाव: {event}', intro: 'नमस्ते {name}, इवेंट का समय या जगह बदल गई है। नई जानकारी नीचे है; इस ईमेल से आपकी कैलेंडर एंट्री अपडेट हो जाती है।' },
  },
  event_cancelled: {
    en: { subject: 'Event cancelled: {event}', intro: 'Hello {name}, we are sorry: this event is cancelled. Your calendar entry is removed with this email.' },
    ar: { subject: 'إلغاء الفعالية: {event}', intro: 'مرحبًا {name}، نأسف لإبلاغك بإلغاء هذه الفعالية. يُحذف موعدك من التقويم بهذه الرسالة.' },
    hi: { subject: 'इवेंट रद्द: {event}', intro: 'नमस्ते {name}, हमें खेद है: यह इवेंट रद्द हो गया है। इस ईमेल से आपकी कैलेंडर एंट्री हटा दी जाती है।' },
  },
  reminder_link: {
    en: { subject: 'Your registration: {event}', intro: 'Hello {name}, this address is already registered for this event. Here is your registration again.' },
    ar: { subject: 'تسجيلك: {event}', intro: 'مرحبًا {name}، هذا العنوان مسجل بالفعل في هذه الفعالية. إليك تسجيلك مرة أخرى.' },
    hi: { subject: 'आपका रजिस्ट्रेशन: {event}', intro: 'नमस्ते {name}, यह पता इस इवेंट के लिए पहले से रजिस्टर है। आपका रजिस्ट्रेशन फिर से नीचे है।' },
  },
};

const WORDS: Record<ContactLanguage, { when: string; where: string; online: string; join: string; ticket: string; code: string; open: string; google: string; outlook: string; ics: string; footer: string; qrAlt: string }> = {
  en: {
    when: 'When',
    where: 'Where',
    online: 'Online',
    join: 'Join online',
    ticket: 'Your ticket',
    code: 'Ticket code',
    open: 'Open my registration (ticket, calendar, cancel)',
    google: 'Add to Google Calendar',
    outlook: 'Add to Outlook',
    ics: 'Download the calendar file (.ics)',
    footer: 'You get this email because you registered for this event with {brand}. It is about your registration only.',
    qrAlt: 'Ticket QR code',
  },
  ar: {
    when: 'الموعد',
    where: 'المكان',
    online: 'عبر الإنترنت',
    join: 'الانضمام عبر الإنترنت',
    ticket: 'تذكرتك',
    code: 'رمز التذكرة',
    open: 'افتح تسجيلي (التذكرة، التقويم، الإلغاء)',
    google: 'أضف إلى تقويم Google',
    outlook: 'أضف إلى Outlook',
    ics: 'نزّل ملف التقويم (.ics)',
    footer: 'وصلتك هذه الرسالة لأنك سجلت في هذه الفعالية لدى {brand}. وهي تخص تسجيلك فقط.',
    qrAlt: 'رمز QR للتذكرة',
  },
  hi: {
    when: 'कब',
    where: 'कहाँ',
    online: 'ऑनलाइन',
    join: 'ऑनलाइन जुड़ें',
    ticket: 'आपका टिकट',
    code: 'टिकट कोड',
    open: 'मेरा रजिस्ट्रेशन खोलें (टिकट, कैलेंडर, रद्द करें)',
    google: 'Google Calendar में जोड़ें',
    outlook: 'Outlook में जोड़ें',
    ics: 'कैलेंडर फ़ाइल (.ics) डाउनलोड करें',
    footer: 'आपको यह ईमेल इसलिए मिला क्योंकि आपने {brand} के इस इवेंट के लिए रजिस्टर किया है। यह सिर्फ़ आपके रजिस्ट्रेशन के बारे में है।',
    qrAlt: 'टिकट का QR कोड',
  },
};

/** "Friday, 18 December 2026, 6:30 pm (Asia/Kolkata)" in the reader's language, in the event's zone. */
export function eventTimeText(start: Date, end: Date, timeZone: string, language: ContactLanguage): string {
  const locale = language === 'ar' ? 'ar-AE-u-nu-latn' : language === 'hi' ? 'hi-IN-u-nu-latn' : 'en-IN';
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone }).format(start);
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone });
  return `${day}, ${time.format(start)} – ${time.format(end)} (${timeZone})`;
}

export type MailRegistration = {
  id: string;
  tenant_id: string;
  brand_id: string;
  brand_name: string;
  contact_id: string | null;
  status: string;
  attend_mode: AttendMode;
  language: ContactLanguage;
  display_name: string;
  email: string | null;
  ticket_version: number;
  event_id: string;
  event_type: EventType;
  title: Record<string, string>;
  default_language: ContactLanguage;
  starts_at: Date;
  ends_at: Date;
  time_zone: string;
  venue_name: string | null;
  venue_address: string | null;
  join_url: string | null;
  sequence: number;
};

/** The columns MailRegistration needs (r = registration, e = event, b = brand). */
export const MAIL_COLUMNS = `r.id, r.tenant_id, r.brand_id, b.name AS brand_name, r.contact_id, r.status, r.attend_mode, r.language, r.display_name, r.email, r.ticket_version, r.event_id,
  e.type AS event_type, e.title, e.default_language, e.starts_at, e.ends_at, e.time_zone, e.venue_name, e.venue_address, e.join_url, e.sequence`;

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

@Injectable()
export class EventMailService {
  private readonly logger = new Logger('EventMail');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SendingGateService) private readonly gate: SendingGateService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(SendsService) private readonly sends: SendsService,
  ) {}

  /** The registrant's own page (ticket, calendar, cancel). */
  ticketUrl(registration: { tenant_id: string; id: string; language: string }): string {
    return `${this.config.webOrigin}/e/ticket/${manageToken(this.config.authSecret, registration.tenant_id, registration.id)}?lang=${registration.language}`;
  }

  icsUrl(registration: { tenant_id: string; id: string }): string {
    return `${this.config.webOrigin}/api/v1/public/event-tickets/${manageToken(this.config.authSecret, registration.tenant_id, registration.id)}/calendar.ics`;
  }

  /** The invite for a registration (attachment: REQUEST / CANCEL; download: PUBLISH). */
  invite(registration: MailRegistration, method: 'REQUEST' | 'CANCEL' | 'PUBLISH', fromEmail: string | null): string {
    const title = textOf(registration.title, registration.language, registration.default_language) || '—';
    const online = registration.attend_mode === 'online' && registration.status === 'confirmed';
    const location = online ? (registration.join_url ?? WORDS[registration.language].online) : [registration.venue_name, registration.venue_address].filter(Boolean).join(', ') || null;
    const host = new URL(this.config.webOrigin).hostname;
    return inviteIcs({
      method,
      uid: inviteUid(registration.id, host),
      sequence: registration.sequence,
      start: registration.starts_at,
      end: registration.ends_at,
      summary: title,
      description: `${registration.brand_name}\n${this.ticketUrl(registration)}`,
      location,
      url: this.ticketUrl(registration),
      timeZone: registration.time_zone,
      organizer: fromEmail ? { email: fromEmail, name: registration.brand_name } : null,
      attendee: registration.email ? { email: registration.email, name: registration.display_name } : null,
      cancelled: method === 'CANCEL',
    });
  }

  /** Builds and sends one email; records what happened. Never throws (the registration stands). */
  async send(tenantId: string, registrationId: string, kind: EventMailKind, now = new Date()): Promise<{ status: 'sent' | 'blocked' | 'failed'; reasons: { code: string; message?: string }[] }> {
    try {
      return await this.sendOrThrow(tenantId, registrationId, kind, now);
    } catch (error) {
      this.logger.warn(`Event email failed: ${(error as Error).message.split('\n')[0]}`);
      await this.log(tenantId, registrationId, kind, 'failed', [{ code: 'event_email_failed' }], null).catch(() => {});
      return { status: 'failed', reasons: [{ code: 'event_email_failed' }] };
    }
  }

  private async sendOrThrow(tenantId: string, registrationId: string, kind: EventMailKind, now: Date) {
    const setup = await this.database.inTenant(tenantId, async (client) => {
      const registration = (
        await client.query<MailRegistration>(`SELECT ${MAIL_COLUMNS} FROM events.registrations r JOIN events.events e ON e.id = r.event_id JOIN tenant.brands b ON b.id = r.brand_id WHERE r.id = $1`, [registrationId])
      ).rows[0];
      if (!registration) return null;
      const domain = (await client.query<{ domain: string }>(`SELECT domain FROM email.sending_domains WHERE brand_id = $1 ORDER BY (status = 'verified') DESC, domain LIMIT 1`, [registration.brand_id])).rows[0]?.domain ?? null;
      return { registration, domain, config: await this.channels.configRow(client, registration.brand_id) };
    });
    if (!setup?.registration.email) return { status: 'blocked' as const, reasons: [{ code: 'event_no_email' }] };
    const { registration, domain, config } = setup;
    if (!domain || !config) {
      const reasons = [{ code: 'email_no_domain' }];
      await this.log(tenantId, registrationId, kind, 'blocked', reasons, null);
      return { status: 'blocked' as const, reasons };
    }
    const from = `events@${domain}`;
    const decision = await this.gate.check(tenantId, { brandId: registration.brand_id, from, recipients: [{ email: registration.email!, contactId: registration.contact_id }], category: 'transactional', hasUnsubscribeLink: false }, registration.language, now);
    const verdict = decision.recipients[0];
    if (!decision.allowed || !verdict?.allowed) {
      const reasons = [...decision.reasons, ...(verdict?.reasons ?? [])].map((reason) => ({ code: reason.code, ...(reason.message ? { message: reason.message } : {}) }));
      await this.log(tenantId, registrationId, kind, 'blocked', reasons, null);
      return { status: 'blocked' as const, reasons };
    }
    const email = await this.compose(registration, kind, from);
    const answer = await this.sends.deliver(config, {
      from: { email: from, name: registration.brand_name },
      to: { email: registration.email!, name: registration.display_name },
      subject: email.subject,
      html: email.html,
      text: email.text,
      metadata: { whin_event_registration: registration.id },
      attachments: email.attachments,
    });
    const status = answer.failure ? ('failed' as const) : ('sent' as const);
    const reasons = answer.failure ? [{ code: answer.failure }] : [];
    await this.log(tenantId, registrationId, kind, status, reasons, answer.messageId);
    return { status, reasons };
  }

  private async log(tenantId: string, registrationId: string, kind: EventMailKind, status: string, reasons: unknown[], messageId: string | null): Promise<void> {
    await this.database.inTenant(tenantId, (client) =>
      client.query(`INSERT INTO events.messages (registration_id, kind, status, reasons, provider_message_id) VALUES ($1, $2, $3, $4, $5)`, [registrationId, kind, status, JSON.stringify(reasons), messageId?.slice(0, 300) ?? null]),
    );
  }

  /** The email in the registrant's language (exported for tests through `compose`). */
  async compose(registration: MailRegistration, kind: EventMailKind, from: string | null): Promise<{ subject: string; text: string; html: string; attachments: EmailAttachment[] }> {
    const language = registration.language;
    const words = WORDS[language];
    const title = textOf(registration.title, language, registration.default_language) || '—';
    const fill = (text: string) => text.replaceAll('{event}', title).replaceAll('{name}', registration.display_name.split(' ')[0] ?? '').replaceAll('{brand}', registration.brand_name);
    const texts = TEXTS[kind][language];
    const confirmed = registration.status === 'confirmed' && (kind === 'confirmed' || kind === 'promoted' || kind === 'updated' || kind === 'reminder_link');
    const showTicket = confirmed && registration.attend_mode === 'in_person';
    const showJoin = confirmed && registration.attend_mode === 'online' && !!registration.join_url;
    const when = eventTimeText(registration.starts_at, registration.ends_at, registration.time_zone, language);
    const where = registration.attend_mode === 'online' ? words.online : [registration.venue_name, registration.venue_address].filter(Boolean).join(', ');
    const ticketUrl = this.ticketUrl(registration);
    const icsUrl = this.icsUrl(registration);
    const links = calendarLinks({ summary: title, description: `${registration.brand_name} · ${ticketUrl}`, location: registration.attend_mode === 'online' ? null : where || null, start: registration.starts_at, end: registration.ends_at });
    const code = ticketCode(this.config.authSecret, registration.tenant_id, registration.id, registration.ticket_version);
    const attachments: EmailAttachment[] = [];
    const cancelling = kind === 'cancelled' || kind === 'event_cancelled';
    const method = cancelling ? 'CANCEL' : 'REQUEST';
    if (confirmed || cancelling) attachments.push({ filename: 'invite.ics', contentType: `text/calendar; charset=utf-8; method=${method}`, content: this.invite(registration, method, from) });
    let qrHtml = '';
    if (showTicket) {
      const svg = qrSvg(qrPayload(code), words.qrAlt);
      if (svg) {
        const png = await sharp(Buffer.from(svg)).resize(240, 240, { kernel: 'nearest' }).png().toBuffer();
        attachments.push({ filename: 'ticket-qr.png', contentType: 'image/png', content: png, cid: 'ticket-qr@whin' });
        qrHtml = `<p style="margin:16px 0 4px;font-weight:bold">${escape(words.ticket)}</p><p style="margin:0"><img src="cid:ticket-qr@whin" width="200" height="200" alt="${escape(words.qrAlt)}"></p><p dir="ltr" style="font-family:monospace;font-size:15px;letter-spacing:1px">${escape(words.code)}: ${escape(codeGroups(code))}</p>`;
      }
    }
    const dir = language === 'ar' ? 'rtl' : 'ltr';
    const button = (href: string, label: string) => `<a href="${escape(href)}" style="display:inline-block;background:#0b2545;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:999px;font-weight:bold">${escape(label)}</a>`;
    const link = (href: string, label: string) => `<a href="${escape(href)}" style="color:#0b2545">${escape(label)}</a>`;
    const calendarHtml = !cancelling ? `<p>${link(links.google, words.google)} · ${link(links.outlook, words.outlook)} · ${link(icsUrl, words.ics)}</p>` : '';
    const html = `<div dir="${dir}" lang="${language}" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2a37;max-width:560px">
<p style="color:#5b6472;margin:0">${escape(registration.brand_name)}</p><h1 style="font-size:20px;margin:4px 0 12px">${escape(title)}</h1>
<p>${escape(fill(texts.intro))}</p>
<p><strong>${escape(words.when)}:</strong> ${escape(when)}<br><strong>${escape(words.where)}:</strong> ${escape(where || '—')}</p>
${showJoin ? `<p>${button(registration.join_url!, words.join)}</p>` : ''}${qrHtml}
${kind !== 'event_cancelled' ? `<p style="margin:20px 0">${button(ticketUrl, words.open)}</p>` : ''}${calendarHtml}
<p style="color:#5b6472;font-size:13px">${escape(fill(words.footer))}</p></div>`;
    const text = [
      registration.brand_name,
      title,
      '',
      fill(texts.intro),
      '',
      `${words.when}: ${when}`,
      `${words.where}: ${where || '—'}`,
      ...(showJoin ? ['', `${words.join}: ${registration.join_url}`] : []),
      ...(showTicket ? ['', `${words.code}: ${codeGroups(code)}`] : []),
      ...(kind !== 'event_cancelled' ? ['', `${words.open}: ${ticketUrl}`] : []),
      ...(!cancelling ? [`${words.ics}: ${icsUrl}`] : []),
      '',
      fill(words.footer),
    ].join('\n');
    return { subject: fill(texts.subject).slice(0, 300), text, html, attachments };
  }
}
