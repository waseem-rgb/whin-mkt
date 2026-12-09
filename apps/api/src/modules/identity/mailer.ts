import nodemailer, { type Transporter } from 'nodemailer';
import type { Language } from '../../errors/messages.js';

export type EmailMessage = { to: string; subject: string; text: string; html: string };

/** Sends emails. Locally they go to the Mailpit test mailbox; tests use an in-memory one. */
export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

export const MAILER = Symbol('Mailer');

/**
 * Identity emails only: sign-up and sign-in codes, password reset, invitations, password changed
 * and other account emails. IDENTITY_EMAIL_PROVIDER=smtp sends them like every other email;
 * resend sends them to the person's real inbox through Resend's HTTP API (hosted test site), while
 * campaigns, surveys, events, loyalty, reports and notifications stay on MAILER (SMTP_URL).
 */
export const IDENTITY_MAILER = Symbol('IdentityMailer');

export const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const RESEND_TIMEOUT_MS = 10_000;

/** A failed identity email; the message never contains the API key. */
export class IdentityMailError extends Error {
  override name = 'IdentityMailError';
}

/** Sends through Resend's HTTP API (POST /emails, Bearer key, JSON). The key is never logged. */
export class ResendMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
    private readonly log: (line: string) => void = (line) => console.error(line),
    private readonly timeoutMs = RESEND_TIMEOUT_MS,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    let response: Response;
    try {
      response = await this.fetchImpl(RESEND_ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ from: this.from, to: [message.to], subject: message.subject, html: message.html, text: message.text }),
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: 'error',
      });
    } catch (error) {
      const reason = (error as Error).name === 'TimeoutError' ? `timed out after ${this.timeoutMs} ms` : (error as Error).name || 'network error';
      this.log(`identity email (Resend) to ${maskEmail(message.to)} failed: ${reason}`);
      throw new IdentityMailError(`identity email could not be sent: ${reason}`);
    }
    if (!response.ok) {
      // Resend answers {"name": "...", "message": "..."}; only those (cut short) are logged.
      const body = (await response.json().catch(() => null)) as { name?: unknown; message?: unknown } | null;
      const detail = [body?.name, body?.message].filter((part) => typeof part === 'string').join(': ').slice(0, 200);
      this.log(`identity email (Resend) to ${maskEmail(message.to)} failed: HTTP ${response.status}${detail ? ` ${detail}` : ''}`);
      throw new IdentityMailError(`identity email could not be sent: HTTP ${response.status}`);
    }
  }
}

/** a***@example.com: enough to find the case in the log, without the whole address. */
function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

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
export type EmailKind = 'code' | 'invite' | 'signup_code' | 'signup_exists' | 'reset' | 'password_changed' | 'privacy_confirm_access' | 'privacy_confirm_erasure' | 'push_confirm' | 'form_confirm' | 'form_confirm_enquiry' | /* M09-03 */ 'journey_notify' | /* M14-01 */ 'event_confirm';

const TEXTS: Record<EmailKind, Record<Language, EmailTexts>> = {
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
  // M00-11: company sign-up and password reset.
  signup_code: {
    en: {
      subject: 'Your WHIN-MKT sign-up code: {code}',
      greeting: 'Hello {name},',
      body: 'Use this code to confirm your email and create {company} on WHIN-MKT. It works once, for 10 minutes.',
      footer: 'If you did not sign up, you can ignore this email: nothing is created without the code.',
    },
    ar: {
      subject: 'رمز التسجيل في WHIN-MKT: {code}',
      greeting: 'مرحبًا {name}،',
      body: 'استخدم هذا الرمز لتأكيد بريدك الإلكتروني وإنشاء {company} على WHIN-MKT. يصلح لمرة واحدة ولمدة 10 دقائق.',
      footer: 'إذا لم تقم بالتسجيل، يمكنك تجاهل هذه الرسالة: لا يُنشأ شيء دون الرمز.',
    },
    hi: {
      subject: 'आपका WHIN-MKT साइन-अप कोड: {code}',
      greeting: 'नमस्ते {name},',
      body: 'अपना ईमेल पक्का करने और WHIN-MKT पर {company} बनाने के लिए यह कोड इस्तेमाल करें। यह एक बार, 10 मिनट तक काम करता है।',
      footer: 'अगर आपने साइन अप नहीं किया, तो इस ईमेल को अनदेखा कर सकते हैं: कोड के बिना कुछ नहीं बनता।',
    },
  },
  signup_exists: {
    en: {
      subject: 'Someone tried to sign up to WHIN-MKT with your email',
      greeting: 'Hello {name},',
      body: 'Someone tried to create a new WHIN-MKT account with this email address. You already have an account: sign in, or reset your password if you have forgotten it.',
      button: 'Reset your password',
      footer: 'If this was not you, you can ignore this email. Nothing was changed.',
    },
    ar: {
      subject: 'حاول شخص ما التسجيل في WHIN-MKT ببريدك الإلكتروني',
      greeting: 'مرحبًا {name}،',
      body: 'حاول شخص ما إنشاء حساب جديد في WHIN-MKT بعنوان البريد الإلكتروني هذا. لديك حساب بالفعل: سجّل الدخول، أو أعد تعيين كلمة المرور إذا نسيتها.',
      button: 'إعادة تعيين كلمة المرور',
      footer: 'إذا لم تكن أنت، يمكنك تجاهل هذه الرسالة. لم يتغيّر شيء.',
    },
    hi: {
      subject: 'किसी ने आपके ईमेल से WHIN-MKT पर साइन अप करने की कोशिश की',
      greeting: 'नमस्ते {name},',
      body: 'किसी ने इस ईमेल पते से WHIN-MKT का नया खाता बनाने की कोशिश की। आपका खाता पहले से है: साइन इन करें, या पासवर्ड भूल गए हों तो उसे रीसेट करें।',
      button: 'अपना पासवर्ड रीसेट करें',
      footer: 'अगर यह आप नहीं थे, तो इस ईमेल को अनदेखा कर सकते हैं। कुछ नहीं बदला गया।',
    },
  },
  reset: {
    en: {
      subject: 'Reset your WHIN-MKT password',
      greeting: 'Hello {name},',
      body: 'Open the link to choose a new password. The link works once, for 30 minutes. After the reset you are signed out everywhere.',
      button: 'Choose a new password',
      footer: 'If you did not ask for this, you can ignore this email. Your password stays the same.',
    },
    ar: {
      subject: 'إعادة تعيين كلمة مرور WHIN-MKT',
      greeting: 'مرحبًا {name}،',
      body: 'افتح الرابط لاختيار كلمة مرور جديدة. يصلح الرابط لمرة واحدة ولمدة 30 دقيقة. بعد إعادة التعيين يُسجَّل خروجك من كل الأجهزة.',
      button: 'اختيار كلمة مرور جديدة',
      footer: 'إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة. تبقى كلمة المرور كما هي.',
    },
    hi: {
      subject: 'अपना WHIN-MKT पासवर्ड रीसेट करें',
      greeting: 'नमस्ते {name},',
      body: 'नया पासवर्ड चुनने के लिए लिंक खोलें। लिंक एक बार, 30 मिनट तक काम करता है। रीसेट के बाद आप हर जगह से साइन आउट हो जाते हैं।',
      button: 'नया पासवर्ड चुनें',
      footer: 'अगर आपने यह नहीं माँगा, तो इस ईमेल को अनदेखा कर सकते हैं। आपका पासवर्ड वही रहेगा।',
    },
  },
  password_changed: {
    en: {
      subject: 'Your WHIN-MKT password was changed',
      greeting: 'Hello {name},',
      body: 'The password of your WHIN-MKT account was just changed, and your other sessions were signed out.',
      footer: 'If this was not you, reset your password at once and tell your company owner.',
    },
    ar: {
      subject: 'تم تغيير كلمة مرور WHIN-MKT',
      greeting: 'مرحبًا {name}،',
      body: 'تم للتو تغيير كلمة مرور حسابك في WHIN-MKT، وسُجّل الخروج من جلساتك الأخرى.',
      footer: 'إذا لم تكن أنت، فأعد تعيين كلمة المرور فورًا وأبلغ مالك شركتك.',
    },
    hi: {
      subject: 'आपका WHIN-MKT पासवर्ड बदल दिया गया',
      greeting: 'नमस्ते {name},',
      body: 'आपके WHIN-MKT खाते का पासवर्ड अभी बदला गया, और आपके दूसरे सेशन से साइन आउट कर दिया गया।',
      footer: 'अगर यह आप नहीं थे, तो तुरंत अपना पासवर्ड रीसेट करें और अपनी कंपनी के मालिक को बताएँ।',
    },
  },
  // M01 system test MF-4 (WD-25): a request made from a preference link is confirmed by the person.
  privacy_confirm_access: {
    en: {
      subject: 'Confirm your request for a copy of your data',
      greeting: 'Hello,',
      body: 'Someone used the link in a message from {brand} to ask for a copy of the personal data {brand} holds about you. If it was you, confirm the request with the button. The link works once, for 24 hours.',
      button: 'Confirm my request',
      footer: 'If it was not you, ignore this email: nothing will happen.',
    },
    ar: {
      subject: 'أكّد طلبك للحصول على نسخة من بياناتك',
      greeting: 'مرحبًا،',
      body: 'استخدم أحدهم الرابط الموجود في رسالة من {brand} لطلب نسخة من البيانات الشخصية التي تحتفظ بها {brand} عنك. إذا كنت أنت، فأكّد الطلب بالزر. يصلح الرابط لمرة واحدة ولمدة 24 ساعة.',
      button: 'تأكيد طلبي',
      footer: 'إذا لم تكن أنت، فتجاهل هذه الرسالة ولن يحدث شيء.',
    },
    hi: {
      subject: 'अपने डेटा की कॉपी के अनुरोध की पुष्टि करें',
      greeting: 'नमस्ते,',
      body: 'किसी ने {brand} के संदेश में दिए लिंक से, {brand} के पास आपके बारे में रखे व्यक्तिगत डेटा की कॉपी माँगी है। अगर यह आप थे, तो बटन से अनुरोध की पुष्टि करें। लिंक एक बार, 24 घंटे तक काम करता है।',
      button: 'मेरे अनुरोध की पुष्टि करें',
      footer: 'अगर यह आप नहीं थे, तो इस ईमेल को अनदेखा करें: कुछ नहीं होगा।',
    },
  },
  privacy_confirm_erasure: {
    en: {
      subject: 'Confirm your request to delete your data',
      greeting: 'Hello,',
      body: 'Someone used the link in a message from {brand} to ask {brand} to delete the personal data it holds about you. If it was you, confirm the request with the button. The link works once, for 24 hours.',
      button: 'Confirm my request',
      footer: 'If it was not you, ignore this email: nothing will be deleted.',
    },
    ar: {
      subject: 'أكّد طلبك لحذف بياناتك',
      greeting: 'مرحبًا،',
      body: 'استخدم أحدهم الرابط الموجود في رسالة من {brand} ليطلب من {brand} حذف البيانات الشخصية التي تحتفظ بها عنك. إذا كنت أنت، فأكّد الطلب بالزر. يصلح الرابط لمرة واحدة ولمدة 24 ساعة.',
      button: 'تأكيد طلبي',
      footer: 'إذا لم تكن أنت، فتجاهل هذه الرسالة ولن يُحذف شيء.',
    },
    hi: {
      subject: 'अपना डेटा मिटाने के अनुरोध की पुष्टि करें',
      greeting: 'नमस्ते,',
      body: 'किसी ने {brand} के संदेश में दिए लिंक से {brand} से कहा है कि वह आपके बारे में रखा व्यक्तिगत डेटा मिटा दे। अगर यह आप थे, तो बटन से अनुरोध की पुष्टि करें। लिंक एक बार, 24 घंटे तक काम करता है।',
      button: 'मेरे अनुरोध की पुष्टि करें',
      footer: 'अगर यह आप नहीं थे, तो इस ईमेल को अनदेखा करें: कुछ नहीं मिटाया जाएगा।',
    },
  },
  push_confirm: {
    en: {
      subject: 'Confirm notifications from {brand}',
      greeting: 'Hello,',
      body: 'Someone used this email address to turn on notifications from {brand} on a device. If it was you, confirm with the button. Nothing is turned on until you do. The link works once, for 24 hours.',
      button: 'Confirm notifications',
      footer: 'If it was not you, ignore this email: no notifications will be sent and nothing about you changes.',
    },
    ar: {
      subject: 'أكّد تلقي الإشعارات من {brand}',
      greeting: 'مرحبًا،',
      body: 'استخدم أحدهم عنوان البريد هذا لتفعيل إشعارات {brand} على جهاز. إذا كنت أنت، فأكّد بالزر. لن يُفعَّل شيء قبل ذلك. يصلح الرابط لمرة واحدة ولمدة 24 ساعة.',
      button: 'تأكيد الإشعارات',
      footer: 'إذا لم تكن أنت، فتجاهل هذه الرسالة: لن تُرسل أي إشعارات ولن يتغير شيء يخصك.',
    },
    hi: {
      subject: '{brand} से सूचनाओं की पुष्टि करें',
      greeting: 'नमस्ते,',
      body: 'किसी ने इस ईमेल पते से किसी डिवाइस पर {brand} की सूचनाएँ चालू की हैं। अगर यह आप थे, तो बटन से पुष्टि करें। तब तक कुछ भी चालू नहीं होगा। लिंक एक बार, 24 घंटे तक काम करता है।',
      button: 'सूचनाओं की पुष्टि करें',
      footer: 'अगर यह आप नहीं थे, तो इस ईमेल को अनदेखा करें: कोई सूचना नहीं भेजी जाएगी और आपके बारे में कुछ नहीं बदलेगा।',
    },
  },
  // M08-01: double opt-in for consent ticked in a form (WD-63).
  form_confirm: {
    en: {
      subject: 'Confirm that {brand} may send you offers',
      greeting: 'Hello,',
      body: 'This email address was used in the form "{form}" to agree that {brand} may send offers and news by {channels}. If it was you, confirm with the button. No marketing messages are sent until you do. The link works once, for 7 days.',
      button: 'Confirm my consent',
      footer: 'If it was not you, ignore this email: no consent is recorded and you will get no marketing messages from this form.',
    },
    ar: {
      subject: 'أكّد موافقتك على تلقي العروض من {brand}',
      greeting: 'مرحبًا،',
      body: 'استُخدم عنوان البريد هذا في النموذج "{form}" للموافقة على أن ترسل {brand} العروض والأخبار عبر {channels}. إذا كنت أنت، فأكّد بالزر. لن تُرسل أي رسائل تسويقية قبل ذلك. يصلح الرابط لمرة واحدة ولمدة 7 أيام.',
      button: 'تأكيد موافقتي',
      footer: 'إذا لم تكن أنت، فتجاهل هذه الرسالة: لن تُسجَّل أي موافقة ولن تصلك رسائل تسويقية من هذا النموذج.',
    },
    hi: {
      subject: 'पुष्टि करें कि {brand} आपको ऑफ़र भेज सकता है',
      greeting: 'नमस्ते,',
      body: 'इस ईमेल पते से फ़ॉर्म "{form}" में सहमति दी गई है कि {brand} आपको {channels} पर ऑफ़र और ख़बरें भेज सकता है। अगर यह आप थे, तो बटन से पुष्टि करें। तब तक कोई मार्केटिंग संदेश नहीं भेजा जाएगा। लिंक एक बार, 7 दिन तक काम करता है।',
      button: 'मेरी सहमति की पुष्टि करें',
      footer: 'अगर यह आप नहीं थे, तो इस ईमेल को अनदेखा करें: कोई सहमति दर्ज नहीं होगी और इस फ़ॉर्म से आपको कोई मार्केटिंग संदेश नहीं मिलेगा।',
    },
  },
  // M08 fix round 1 (WD-89): an answer from an address we already know waits for this link.
  form_confirm_enquiry: {
    en: {
      subject: 'Confirm your enquiry to {brand}',
      greeting: 'Hello,',
      body: 'This email address was used to send an enquiry to {brand} with the form "{form}". If it was you, confirm with the button so {brand} can answer you. Nothing is added to your details until you do. The link works once, for 7 days.',
      button: 'Confirm my enquiry',
      footer: 'If it was not you, ignore this email: nothing about you changes and you will not be contacted about this enquiry.',
    },
    ar: {
      subject: 'أكّد استفسارك إلى {brand}',
      greeting: 'مرحبًا،',
      body: 'استُخدم عنوان البريد هذا لإرسال استفسار إلى {brand} عبر النموذج "{form}". إذا كنت أنت، فأكّد بالزر حتى تتمكن {brand} من الرد عليك. لن يُضاف شيء إلى بياناتك قبل ذلك. يصلح الرابط لمرة واحدة ولمدة 7 أيام.',
      button: 'تأكيد استفساري',
      footer: 'إذا لم تكن أنت، فتجاهل هذه الرسالة: لن يتغير شيء يخصك ولن يتواصل معك أحد بشأن هذا الاستفسار.',
    },
    hi: {
      subject: '{brand} को भेजी अपनी पूछताछ की पुष्टि करें',
      greeting: 'नमस्ते,',
      body: 'इस ईमेल पते से फ़ॉर्म "{form}" द्वारा {brand} को एक पूछताछ भेजी गई है। अगर यह आप थे, तो बटन से पुष्टि करें ताकि {brand} आपको जवाब दे सके। तब तक आपकी जानकारी में कुछ नहीं जोड़ा जाएगा। लिंक एक बार, 7 दिन तक काम करता है।',
      button: 'मेरी पूछताछ की पुष्टि करें',
      footer: 'अगर यह आप नहीं थे, तो इस ईमेल को अनदेखा करें: आपके बारे में कुछ नहीं बदलेगा और इस पूछताछ के बारे में आपसे संपर्क नहीं किया जाएगा।',
    },
  },
  // M14-01 (WD-89): a registration with an address we already know waits for this link.
  event_confirm: {
    en: {
      subject: 'Confirm your registration for {event}',
      greeting: 'Hello,',
      body: 'This email address was used to register for "{event}" by {brand}. If it was you, confirm with the button and we send you your ticket. Nothing happens until you do. The link works once, for 7 days.',
      button: 'Confirm my registration',
      footer: 'If it was not you, ignore this email: no registration is made and nothing about you changes.',
    },
    ar: {
      subject: 'أكّد تسجيلك في {event}',
      greeting: 'مرحبًا،',
      body: 'استُخدم عنوان البريد هذا للتسجيل في "{event}" لدى {brand}. إذا كنت أنت، فأكّد بالزر وسنرسل إليك تذكرتك. لن يحدث شيء قبل ذلك. يصلح الرابط لمرة واحدة ولمدة 7 أيام.',
      button: 'تأكيد تسجيلي',
      footer: 'إذا لم تكن أنت، فتجاهل هذه الرسالة: لن يتم أي تسجيل ولن يتغير شيء يخصك.',
    },
    hi: {
      subject: '{event} के लिए अपने रजिस्ट्रेशन की पुष्टि करें',
      greeting: 'नमस्ते,',
      body: 'इस ईमेल पते से {brand} के "{event}" के लिए रजिस्टर किया गया है। अगर यह आप थे, तो बटन से पुष्टि करें और हम आपको आपका टिकट भेजेंगे। तब तक कुछ नहीं होगा। लिंक एक बार, 7 दिन तक काम करता है।',
      button: 'मेरे रजिस्ट्रेशन की पुष्टि करें',
      footer: 'अगर यह आप नहीं थे, तो इस ईमेल को अनदेखा करें: कोई रजिस्ट्रेशन नहीं होगा और आपके बारे में कुछ नहीं बदलेगा।',
    },
  },
  // M09-03: "Notify a team member" from a journey step (to a member of the company only).
  journey_notify: {
    en: {
      subject: 'Journey "{journey}": {contact} needs you',
      greeting: 'Hello {name},',
      body: '{contact} reached the step "{step}" of the journey "{journey}". {note}',
      button: 'Open the contact',
      footer: 'You get this because the journey names you. Ask the journey owner to change it if it should go to someone else.',
    },
    ar: {
      subject: 'الرحلة "{journey}": {contact} يحتاج إليك',
      greeting: 'مرحبًا {name}،',
      body: 'وصل {contact} إلى الخطوة "{step}" في الرحلة "{journey}". {note}',
      button: 'فتح جهة الاتصال',
      footer: 'وصلتك هذه الرسالة لأن الرحلة تذكر اسمك. اطلب من مسؤول الرحلة تغيير ذلك إن كان يجب أن تصل إلى شخص آخر.',
    },
    hi: {
      subject: 'जर्नी "{journey}": {contact} को आपकी ज़रूरत है',
      greeting: 'नमस्ते {name},',
      body: '{contact} जर्नी "{journey}" के चरण "{step}" तक पहुँचे। {note}',
      button: 'संपर्क खोलें',
      footer: 'आपको यह इसलिए मिला क्योंकि जर्नी में आपका नाम है। अगर यह किसी और को जाना चाहिए, तो जर्नी के ज़िम्मेदार से बदलने को कहें।',
    },
  },
};

/**
 * One email as plain text and simple HTML. A sign-in code is shown large (pass `code`); an
 * invitation has one button link (pass `url`). Values are escaped: people type names.
 */
export function buildEmail(
  kind: EmailKind,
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
    : !url
      ? ''
      : `<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#0b2545;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold">${html(texts.button ?? '')}</a></p>`;
  return {
    to,
    subject: plain(texts.subject),
    text: [plain(texts.greeting), '', plain(texts.body), '', ...(code || url ? [code ?? url, ''] : []), plain(texts.footer)].join('\n'),
    // Email programs do not support CSS variables: the brand navy and ink are written out.
    html: `<div dir="${dir}" lang="${language}" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2a37;max-width:520px">
<p>${html(texts.greeting)}</p><p>${html(texts.body)}</p>${action}<p style="color:#5b6472;font-size:13px">${html(texts.footer)}</p></div>`,
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
