// M16: the survey rules with no database: the question document (types, options, show-if logic)
// and its check, which questions a person sees, the answers' check, the NPS / CSAT score and its
// category (WD-215), the built-in NPS and CSAT templates in EN/AR/HI, the invite email's words and
// the CSV export. Shared by the API and its tests.
import { createHash, randomBytes } from 'node:crypto';
import type { FieldProblem } from '../../errors/api-error.js';

export type Lang = 'en' | 'ar' | 'hi';
export const LANGS: readonly Lang[] = ['en', 'ar', 'hi'];
export type Texts = Partial<Record<Lang, string>>;

export const QUESTION_TYPES = ['nps', 'csat', 'rating', 'single', 'multi', 'text', 'yesno'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export type Option = { key: string; label: Texts };
export type ShowIf = { question: string; in: string[] };
export type Question = { key: string; type: QuestionType; label: Texts; options?: Option[]; required: boolean; showIf?: ShowIf };
export type Answers = Record<string, string | number | string[]>;
export type Category = 'promoter' | 'passive' | 'detractor';

export const MAX_QUESTIONS = 30;
export const MAX_OPTIONS = 20;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** A text in the asked language, else English, else the first one there is. */
export function textIn(texts: Texts | null | undefined, language: Lang): string {
  if (!texts) return '';
  return texts[language] || texts.en || Object.values(texts).find((value) => !!value) || '';
}

/** {"en": "...", "ar": "..."}: known languages only, each within `max` characters. */
export function readTexts(value: unknown, field: string, problems: FieldProblem[], max: number, required = true): Texts {
  const out: Texts = {};
  if (value !== undefined && value !== null && (typeof value !== 'object' || Array.isArray(value))) {
    problems.push({ field, code: 'field_invalid' });
    return out;
  }
  for (const [key, text] of Object.entries((value as Record<string, unknown>) ?? {})) {
    if (!LANGS.includes(key as Lang) || typeof text !== 'string') {
      problems.push({ field, code: 'field_invalid' });
      return out;
    }
    const trimmed = text.trim();
    if (trimmed.length > max) problems.push({ field, code: 'field_too_long' });
    else if (trimmed) out[key as Lang] = trimmed;
  }
  if (required && Object.keys(out).length === 0) problems.push({ field, code: 'field_required' });
  return out;
}

/** The values a question's answer can take, as text (for show-if). Null: any free value. */
function valuesOf(question: Question): string[] | null {
  switch (question.type) {
    case 'nps':
      return [...Array.from({ length: 11 }, (_, n) => String(n)), 'promoter', 'passive', 'detractor'];
    case 'csat':
      return [...['1', '2', '3', '4', '5'], 'promoter', 'passive', 'detractor'];
    case 'rating':
      return ['1', '2', '3', '4', '5'];
    case 'yesno':
      return ['yes', 'no'];
    case 'single':
    case 'multi':
      return (question.options ?? []).map((option) => option.key);
    case 'text':
      return null;
  }
}

/** Checks a question document. Returns the clean questions (and adds problems). */
export function readQuestions(value: unknown, problems: FieldProblem[]): Question[] {
  if (!Array.isArray(value) || value.length === 0) {
    problems.push({ field: 'questions', code: 'field_required' });
    return [];
  }
  if (value.length > MAX_QUESTIONS) {
    problems.push({ field: 'questions', code: 'survey_too_many_questions' });
    return [];
  }
  const out: Question[] = [];
  const seen = new Set<string>();
  value.forEach((raw, index) => {
    const at = `questions.${index}`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return problems.push({ field: at, code: 'field_invalid' });
    const item = raw as Record<string, unknown>;
    const extra = Object.keys(item).filter((key) => !['key', 'type', 'label', 'options', 'required', 'showIf'].includes(key));
    if (extra.length) return problems.push({ field: `${at}.${extra[0]}`, code: 'field_invalid' });
    if (typeof item.key !== 'string' || !KEY.test(item.key)) return problems.push({ field: `${at}.key`, code: 'field_invalid' });
    if (seen.has(item.key)) return problems.push({ field: `${at}.key`, code: 'survey_question_key_taken' });
    if (!(QUESTION_TYPES as readonly unknown[]).includes(item.type)) return problems.push({ field: `${at}.type`, code: 'invalid_choice' });
    const type = item.type as QuestionType;
    const label = readTexts(item.label, `${at}.label`, problems, 500);
    let options: Option[] | undefined;
    if (type === 'single' || type === 'multi') {
      if (!Array.isArray(item.options) || item.options.length < 2 || item.options.length > MAX_OPTIONS) {
        problems.push({ field: `${at}.options`, code: 'survey_options_needed' });
        options = [];
      } else {
        const keys = new Set<string>();
        options = item.options.map((option, n) => {
          const o = (option ?? {}) as Record<string, unknown>;
          if (typeof o.key !== 'string' || !KEY.test(o.key) || keys.has(o.key)) problems.push({ field: `${at}.options.${n}.key`, code: 'field_invalid' });
          keys.add(String(o.key));
          return { key: String(o.key), label: readTexts(o.label, `${at}.options.${n}.label`, problems, 200) };
        });
      }
    } else if (item.options !== undefined) problems.push({ field: `${at}.options`, code: 'field_invalid' });
    if (item.required !== undefined && typeof item.required !== 'boolean') problems.push({ field: `${at}.required`, code: 'field_invalid' });
    const question: Question = { key: item.key, type, label, required: item.required === true, ...(options ? { options } : {}) };
    if (item.showIf !== undefined && item.showIf !== null) {
      const showIf = item.showIf as Record<string, unknown>;
      // Logic: shown only when an EARLIER question's answer is one of the values (no loops).
      const earlier = out.find((one) => one.key === showIf?.question);
      const allowed = earlier ? valuesOf(earlier) : null;
      if (!earlier || earlier.type === 'text' || !Array.isArray(showIf.in) || showIf.in.length === 0 || showIf.in.length > 20 || !showIf.in.every((one) => typeof one === 'string' && (allowed ?? []).includes(one))) {
        problems.push({ field: `${at}.showIf`, code: 'survey_logic_invalid' });
      } else question.showIf = { question: earlier.key, in: [...new Set(showIf.in as string[])] };
    }
    seen.add(item.key);
    out.push(question);
  });
  return out;
}

/** NPS: 9–10 promoter, 7–8 passive, 0–6 detractor. CSAT (1–5): 4–5, 3, 1–2 (WD-215). */
export function categoryOf(type: 'nps' | 'csat', score: number): Category {
  if (type === 'nps') return score >= 9 ? 'promoter' : score >= 7 ? 'passive' : 'detractor';
  return score >= 4 ? 'promoter' : score === 3 ? 'passive' : 'detractor';
}

/** What an answer means as show-if values ("9" and "promoter"; the option keys of a multi). */
function answerValues(question: Question, answer: Answers[string] | undefined): string[] {
  if (answer === undefined) return [];
  if (Array.isArray(answer)) return answer;
  const text = String(answer);
  if (question.type === 'nps' || question.type === 'csat') return [text, categoryOf(question.type, Number(answer))];
  return [text];
}

/** Whether a question is shown, given the answers so far (its show-if question must be shown too). */
export function isShown(questions: Question[], key: string, answers: Answers): boolean {
  const question = questions.find((one) => one.key === key);
  if (!question) return false;
  if (!question.showIf) return true;
  const parent = questions.find((one) => one.key === question.showIf!.question);
  if (!parent || !isShown(questions, parent.key, answers)) return false;
  return answerValues(parent, answers[parent.key]).some((value) => question.showIf!.in.includes(value));
}

/**
 * Checks a person's answers against the questions: only shown questions count (answers to hidden
 * ones are dropped), required ones must be there, each value must fit its type.
 */
export function checkAnswers(questions: Question[], value: unknown): { answers: Answers; problems: FieldProblem[] } {
  const problems: FieldProblem[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { answers: {}, problems: [{ field: 'answers', code: 'field_invalid' }] };
  const raw = value as Record<string, unknown>;
  const answers: Answers = {};
  for (const question of questions) {
    const given = raw[question.key];
    const empty = given === undefined || given === null || given === '' || (Array.isArray(given) && given.length === 0);
    if (empty) continue;
    const field = `answers.${question.key}`;
    switch (question.type) {
      case 'nps':
      case 'csat':
      case 'rating': {
        const max = question.type === 'nps' ? 10 : 5;
        const min = question.type === 'nps' ? 0 : 1;
        const n = typeof given === 'string' && /^\d{1,2}$/.test(given) ? Number(given) : given;
        if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) problems.push({ field, code: 'field_invalid' });
        else answers[question.key] = n;
        break;
      }
      case 'yesno':
        if (given !== 'yes' && given !== 'no') problems.push({ field, code: 'field_invalid' });
        else answers[question.key] = given;
        break;
      case 'single':
        if (typeof given !== 'string' || !(question.options ?? []).some((option) => option.key === given)) problems.push({ field, code: 'field_invalid' });
        else answers[question.key] = given;
        break;
      case 'multi':
        if (!Array.isArray(given) || !given.every((one) => typeof one === 'string' && (question.options ?? []).some((option) => option.key === one))) problems.push({ field, code: 'field_invalid' });
        else answers[question.key] = [...new Set(given as string[])];
        break;
      case 'text':
        if (typeof given !== 'string') problems.push({ field, code: 'field_invalid' });
        else if (given.trim().length > 2000) problems.push({ field, code: 'field_too_long' });
        else if (given.trim()) answers[question.key] = given.trim();
        break;
    }
  }
  // Hidden questions: their answers go; shown required ones must be answered.
  for (const question of questions) {
    if (!isShown(questions, question.key, answers)) delete answers[question.key];
    else if (question.required && answers[question.key] === undefined && !problems.some((p) => p.field === `answers.${question.key}`)) problems.push({ field: `answers.${question.key}`, code: 'field_required' });
  }
  return { answers, problems };
}

/** The score and category of a response: from its first NPS or CSAT question. */
export function scoreOf(questions: Question[], answers: Answers): { score: number | null; category: Category | null } {
  const scored = questions.find((question) => (question.type === 'nps' || question.type === 'csat') && typeof answers[question.key] === 'number');
  if (!scored) return { score: null, category: null };
  const score = answers[scored.key] as number;
  return { score, category: categoryOf(scored.type as 'nps' | 'csat', score) };
}

/** The comments of a response (its free-text answers). */
export function commentsOf(questions: Question[], answers: Answers): string[] {
  return questions.filter((question) => question.type === 'text' && typeof answers[question.key] === 'string').map((question) => answers[question.key] as string);
}

/** NPS = % promoters − % detractors (whole number), from the counts. Null without answers. */
export function npsOf(counts: { promoter: number; passive: number; detractor: number }): number | null {
  const total = counts.promoter + counts.passive + counts.detractor;
  if (!total) return null;
  return Math.round(((counts.promoter - counts.detractor) * 100) / total);
}

// ------------------------------------------------------------------ templates (M16-01)

export const TEMPLATES: Record<'nps' | 'csat', { name: string; title: Texts; intro: Texts; thanks: Texts; questions: Question[] }> = {
  nps: {
    name: 'Customer NPS',
    title: { en: 'How are we doing?', ar: 'ما رأيك بنا؟', hi: 'हम कैसा कर रहे हैं?' },
    intro: { en: 'Two quick questions. It takes less than a minute.', ar: 'سؤالان سريعان. لن يستغرق ذلك أكثر من دقيقة.', hi: 'दो छोटे सवाल। एक मिनट से कम समय लगेगा।' },
    thanks: { en: 'Thank you for your feedback!', ar: 'شكرًا على ملاحظاتك!', hi: 'आपकी राय के लिए धन्यवाद!' },
    questions: [
      {
        key: 'nps',
        type: 'nps',
        required: true,
        label: { en: 'How likely are you to recommend {brand} to a friend or colleague?', ar: 'ما مدى احتمال أن توصي بـ {brand} لصديق أو زميل؟', hi: 'आप {brand} को किसी दोस्त या सहकर्मी को सुझाने की कितनी संभावना रखते हैं?' },
      },
      { key: 'reason', type: 'text', required: false, label: { en: 'What is the main reason for your score?', ar: 'ما السبب الرئيسي لتقييمك؟', hi: 'आपके स्कोर का मुख्य कारण क्या है?' } },
    ],
  },
  csat: {
    name: 'Delivery CSAT',
    title: { en: 'How was your order?', ar: 'كيف كان طلبك؟', hi: 'आपका ऑर्डर कैसा रहा?' },
    intro: { en: 'Tell us about your recent order.', ar: 'أخبرنا عن طلبك الأخير.', hi: 'अपने हाल के ऑर्डर के बारे में बताएँ।' },
    thanks: { en: 'Thank you for your feedback!', ar: 'شكرًا على ملاحظاتك!', hi: 'आपकी राय के लिए धन्यवाद!' },
    questions: [
      { key: 'csat', type: 'csat', required: true, label: { en: 'How satisfied are you with your recent order from {brand}?', ar: 'ما مدى رضاك عن طلبك الأخير من {brand}؟', hi: '{brand} से अपने हाल के ऑर्डर से आप कितने संतुष्ट हैं?' } },
      { key: 'comment', type: 'text', required: false, label: { en: 'Anything we could do better?', ar: 'هل هناك ما يمكننا تحسينه؟', hi: 'क्या हम कुछ बेहतर कर सकते हैं?' } },
    ],
  },
};

/** The page's words with the brand filled in. */
export const fillBrand = (text: string, brand: string) => text.replaceAll('{brand}', brand);

// ------------------------------------------------------------------ tokens

/** A personal invite token (32 random bytes, base64url, 43 characters): only its SHA-256 is kept. */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const INVITE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const PUBLIC_KEY = /^[a-z0-9]{16}$/;

/** A survey's public key for the hosted link (16 lower-case letters and digits, about 82 bits). */
export function newPublicKey(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(randomBytes(16), (byte) => alphabet[byte % alphabet.length]).join('');
}

/** The quarter a company-local date is in ("2026-Q4"). */
export function quarterOf(localDate: string): string {
  const [year, month] = localDate.split('-').map(Number) as [number, number];
  return `${year}-Q${Math.floor((month - 1) / 3) + 1}`;
}

// ------------------------------------------------------------------ the invite email (WD-213)

const MAIL: Record<Lang, { button: string; footer: string; unsubscribe: string; npsHint: string; csatHint: string }> = {
  en: { button: 'Answer the survey', footer: 'You get this email because you agreed to hear from {brand}.', unsubscribe: 'Unsubscribe', npsHint: '0 = not at all likely, 10 = extremely likely', csatHint: '1 = very unhappy, 5 = very happy' },
  ar: { button: 'أجب عن الاستبيان', footer: 'تصلك هذه الرسالة لأنك وافقت على تلقي الرسائل من {brand}.', unsubscribe: 'إلغاء الاشتراك', npsHint: '0 = غير محتمل إطلاقًا، 10 = محتمل جدًا', csatHint: '1 = غير راضٍ إطلاقًا، 5 = راضٍ جدًا' },
  hi: { button: 'सर्वे का जवाब दें', footer: 'आपको यह ईमेल इसलिए मिला क्योंकि आपने {brand} से संदेश पाने की सहमति दी है।', unsubscribe: 'सदस्यता छोड़ें', npsHint: '0 = बिल्कुल संभावना नहीं, 10 = बहुत ज़्यादा संभावना', csatHint: '1 = बहुत नाख़ुश, 5 = बहुत ख़ुश' },
};

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * The invite email in the contact's language: the survey's title and intro, the first question
 * with one-click scores for NPS / CSAT (each opens the page with that score chosen), the button, and
 * the marketing footer with the unsubscribe link.
 */
export function composeInvite(language: Lang, facts: { brand: string; name: string; title: Texts; intro: Texts; first: Question | undefined; link: string; unsubscribeUrl: string | null }) {
  const words = MAIL[language];
  const fill = (text: string) => fillBrand(text, facts.brand);
  const title = fill(textIn(facts.title, language));
  const intro = fill(textIn(facts.intro, language));
  const scale = facts.first && (facts.first.type === 'nps' || facts.first.type === 'csat') ? facts.first : null;
  const scores = scale ? (scale.type === 'nps' ? Array.from({ length: 11 }, (_, n) => n) : [1, 2, 3, 4, 5]) : [];
  const dir = language === 'ar' ? 'rtl' : 'ltr';
  const footer = fill(words.footer);
  const html = `<div dir="${dir}" lang="${language}" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2a37;max-width:560px">
<p style="color:#5b6472;margin:0">${escape(facts.brand)}</p>
<h1 style="font-size:20px">${escape(title)}</h1>
${facts.name ? `<p>${escape(facts.name)},</p>` : ''}
${intro ? `<p>${escape(intro)}</p>` : ''}
${scale ? `<p><strong>${escape(fill(textIn(scale.label, language)))}</strong></p>
<p dir="ltr">${scores.map((n) => `<a href="${escape(`${facts.link}?score=${n}`)}" style="display:inline-block;min-width:28px;padding:6px 4px;margin:2px;border:1px solid #c9d1dc;border-radius:4px;text-align:center;color:#0b2545;text-decoration:none">${n}</a>`).join('')}</p>
<p style="color:#5b6472;font-size:13px">${escape(scale.type === 'nps' ? words.npsHint : words.csatHint)}</p>` : ''}
<p><a href="${escape(facts.link)}" style="display:inline-block;padding:10px 16px;background:#0b2545;color:#fff;border-radius:6px;text-decoration:none">${escape(words.button)}</a></p>
<p style="color:#5b6472;font-size:13px">${escape(footer)}${facts.unsubscribeUrl ? ` <a href="${escape(facts.unsubscribeUrl)}" style="color:#0b2545">${escape(words.unsubscribe)}</a>` : ''}</p></div>`;
  const text = [facts.brand, '', title, ...(intro ? ['', intro] : []), '', `${words.button}: ${facts.link}`, '', `${footer}${facts.unsubscribeUrl ? ` ${words.unsubscribe}: ${facts.unsubscribeUrl}` : ''}`].join('\n');
  return { subject: title.slice(0, 300), html, text };
}

const REFERRAL_MAIL: Record<Lang, { subject: string; text: string; button: string }> = {
  en: { subject: 'Share {brand} with a friend', text: 'Thank you for recommending us! Share your personal link: your friend gets a welcome bonus and you earn points when they shop.', button: 'Invite a friend' },
  ar: { subject: 'شارك {brand} مع صديق', text: 'شكرًا على توصيتك بنا! شارك رابطك الخاص: يحصل صديقك على مكافأة ترحيبية وتكسب نقاطًا عندما يتسوق.', button: 'ادعُ صديقًا' },
  hi: { subject: '{brand} को किसी दोस्त के साथ शेयर करें', text: 'हमें सुझाने के लिए धन्यवाद! अपना निजी लिंक शेयर करें: आपके दोस्त को स्वागत बोनस मिलेगा और उनकी ख़रीदारी पर आपको पॉइंट मिलेंगे।', button: 'दोस्त को बुलाएँ' },
};

/** M16-03: the promoter's referral invite (marketing). */
export function composeReferral(language: Lang, facts: { brand: string; link: string; unsubscribeUrl: string | null }) {
  const words = REFERRAL_MAIL[language];
  const footer = fillBrand(MAIL[language].footer, facts.brand);
  const dir = language === 'ar' ? 'rtl' : 'ltr';
  const subject = fillBrand(words.subject, facts.brand);
  const html = `<div dir="${dir}" lang="${language}" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2a37;max-width:560px">
<p style="color:#5b6472;margin:0">${escape(facts.brand)}</p>
<p>${escape(words.text)}</p>
<p><a href="${escape(facts.link)}" style="display:inline-block;padding:10px 16px;background:#0b2545;color:#fff;border-radius:6px;text-decoration:none">${escape(words.button)}</a></p>
<p dir="ltr" style="font-family:monospace">${escape(facts.link)}</p>
<p style="color:#5b6472;font-size:13px">${escape(footer)}${facts.unsubscribeUrl ? ` <a href="${escape(facts.unsubscribeUrl)}" style="color:#0b2545">${escape(MAIL[language].unsubscribe)}</a>` : ''}</p></div>`;
  const text = [facts.brand, '', words.text, '', `${words.button}: ${facts.link}`, '', `${footer}${facts.unsubscribeUrl ? ` ${MAIL[language].unsubscribe}: ${facts.unsubscribeUrl}` : ''}`].join('\n');
  return { subject, html, text };
}

// ------------------------------------------------------------------ CSV export (M16-02)

/** One CSV cell: quoted, inner quotes doubled; a leading = + - @ is defused (spreadsheet formulas). */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : Array.isArray(value) ? value.join('; ') : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(rows: unknown[][]): string {
  return `﻿${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
