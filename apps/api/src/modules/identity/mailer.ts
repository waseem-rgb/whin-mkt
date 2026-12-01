import nodemailer, { type Transporter } from 'nodemailer';
import type { Language } from '../../errors/messages.js';

export type EmailMessage = { to: string; subject: string; text: string; html: string };

/** Sends emails. Locally they go to the Mailpit test mailbox; tests use an in-memory one. */
export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

export const MAILER = Symbol('Mailer');

/** Sends through SMTP (Mailpit on this Mac: SMTP_URL=smtp://127.0.0.1:1026). */
export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;

  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport(smtpUrl);
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...message });
  }
}

type EmailTexts = { subject: string; greeting: string; body: string; footer: string; button?: string };

// Plain and short, in the recipient's language. {placeholders} are filled in by buildEmail.
const TEXTS: Record<'code' | 'invite', Record<Language, EmailTexts>> = {
  code: {
    en: {
      subject: 'Your WHIN-MKT sign-in code: {code}',
      greeting: 'Hello {name},',
      body: 'Use this code to finish signing in to WHIN-MKT. It works once, for 10 minutes.',
      footer: 'If you did not try to sign in, change your password and tell your company owner.',
    },
    ar: {
      subject: 'رمز تسجيل الدخول إلى WHIN-MKT: {code}',
      greeting: 'مرحبًا {name}،',
      body: 'استخدم هذا الرمز لإكمال تسجيل الدخول إلى WHIN-MKT. يصلح لمرة واحدة ولمدة 10 دقائق.',
      footer: 'إذا لم تحاول تسجيل الدخول، فغيّر كلمة المرور وأبلغ مالك شركتك.',
    },
    hi: {
      subject: 'आपका WHIN-MKT साइन-इन कोड: {code}',
      greeting: 'नमस्ते {name},',
      body: 'WHIN-MKT में साइन इन पूरा करने के लिए यह कोड इस्तेमाल करें। यह एक बार, 10 मिनट तक काम करता है।',
      footer: 'अगर आपने साइन इन करने की कोशिश नहीं की, तो अपना पासवर्ड बदलें और अपनी कंपनी के मालिक को बताएँ।',
    },
  },
  invite: {
    en: {
      subject: '{inviter} invited you to {company} on WHIN-MKT',
      greeting: 'Hello,',
      body: '{inviter} invited you to work in {company} on WHIN-MKT. Open the link to set your name and password. The link works for 7 days.',
      button: 'Accept invitation',
      footer: 'If you were not expecting this, you can ignore this email.',
    },
    ar: {
      subject: 'دعاك {inviter} إلى {company} على WHIN-MKT',
      greeting: 'مرحبًا،',
      body: 'دعاك {inviter} للعمل في {company} على WHIN-MKT. افتح الرابط لتحديد اسمك وكلمة المرور. يصلح الرابط لمدة 7 أيام.',
      button: 'قبول الدعوة',
      footer: 'إذا لم تكن تتوقع هذه الرسالة، يمكنك تجاهلها.',
    },
    hi: {
      subject: '{inviter} ने आपको WHIN-MKT पर {company} में आमंत्रित किया है',
      greeting: 'नमस्ते,',
      body: '{inviter} ने आपको WHIN-MKT पर {company} में काम करने के लिए आमंत्रित किया है। अपना नाम और पासवर्ड सेट करने के लिए लिंक खोलें। लिंक 7 दिन तक काम करता है।',
      button: 'निमंत्रण स्वीकार करें',
      footer: 'अगर आपको इसकी उम्मीद नहीं थी, तो इस ईमेल को अनदेखा कर सकते हैं।',
    },
  },
};

/**
 * One email as plain text and simple HTML. A sign-in code is shown large (pass `code`); an
 * invitation has one button link (pass `url`). Values are escaped: people type names.
 */
export function buildEmail(
  kind: 'code' | 'invite',
  to: string,
  language: Language,
  values: Record<string, string>,
  url = '',
): EmailMessage {
  const texts = TEXTS[kind][language];
  const fill = (text: string, escape: (value: string) => string) =>
    text.replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(values, name) ? escape(values[name]!) : match));
  const plain = (text: string) => fill(text, (value) => value);
  const html = (text: string) => fill(escapeHtml(text), escapeHtml);
  const dir = language === 'ar' ? 'rtl' : 'ltr';
  const code = values.code;
  const action = code
    ? `<p dir="ltr" style="margin:24px 0;font-size:32px;font-weight:bold;letter-spacing:8px;font-family:monospace">${escapeHtml(code)}</p>`
    : `<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#0b2545;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold">${html(texts.button ?? '')}</a></p>`;
  return {
    to,
    subject: plain(texts.subject),
    text: [plain(texts.greeting), '', plain(texts.body), '', code ?? url, '', plain(texts.footer)].join('\n'),
    // Email programs do not support CSS variables: the brand navy and ink are written out.
    html: `<div dir="${dir}" lang="${language}" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2a37;max-width:520px">
<p>${html(texts.greeting)}</p><p>${html(texts.body)}</p>${action}<p style="color:#5b6472;font-size:13px">${html(texts.footer)}</p></div>`,
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
