// M09-05: the fake provider's Journey agent (no real model). It reads the sentence clause by clause
// in English, Arabic or Hindi (what starts it: a form, a purchase, a birthday, a segment; then send
// email / WhatsApp / SMS, wait N days, "if they opened" / "if the score is at least N", hand to
// sales), picks the brand's templates and form from the tool description (never inventing an id),
// leaves the rest out ("to fill"), sends the definition to journeys.draft, then gives the final
// answer with a note per step in the person's language. Sentences containing "zz7-recovery" first
// send a step of an unknown type, corrected only after journeys.draft refuses it, so the correction
// path is tested without a real model.
import type { ProviderRequest } from './providers.js';

type Lang = 'en' | 'ar' | 'hi';
type Node = { id: string; type: string; config: Record<string, unknown> };
type Edge = { from: string; to: string; branch?: 'yes' | 'no' };
type Listed = { channel: string; id: string; category: string; name: string; language?: string };

const languageOf = (request: ProviderRequest): Lang => (/\(Arabic\)/.test(request.system) ? 'ar' : /\(Hindi\)/.test(request.system) ? 'hi' : 'en');

const RE = {
  form: /form|enquir|sign ?up|نموذج|استمارة|استفسار|फ़ॉर्म|फॉर्म|पूछताछ/i,
  purchase: /\b(buy|buys|bought|purchase[sd]?|orders?)\b|يشتري|اشترى|شراء|ख़रीद|खरीद|ऑर्डर/i,
  birthday: /birthday|anniversary|ميلاد|ذكرى|जन्मदिन|सालगिरह/i,
  segment: /segment|شريحة|सेगमेंट/i,
  branch: /^\s*(?:and\s+|و\s*|और\s+)?(if|when they|إذا|إن|لو|अगर|यदि)\b|^\s*(?:و\s*|और\s+)?(إذا|إن|لو|अगर|यदि)/i,
  opened: /open|فتح|खोल/i,
  score: /score|نقاط|स्कोर/i,
  wait: /wait|after|انتظر|بعد|रुक|बाद/i,
  email: /e-?mail|بريد|ईमेल/i,
  whatsapp: /whats ?app|واتساب|व्हाट्सऐप|व्हाट्सएप/i,
  sms: /\bsms\b|text message|رسالة نصية|एसएमएस/i,
  sales: /sales|call|task|salesperson|مبيعات|اتصال|مهمة|सेल्स|कॉल|टास्क/i,
  welcome: /welcome|thank|ترحيب|شكر|स्वागत|धन्यवाद/i,
};

const WORDS: Record<Lang, { name: string; why: Record<string, string>; explanation: string; reasons: string[]; fallback: string; notCovered: string }> = {
  en: {
    name: 'AI draft journey',
    why: {
      send_email: 'Sends the email you asked for.',
      send_whatsapp: 'Sends the WhatsApp message you asked for.',
      send_sms: 'Sends the SMS you asked for.',
      wait: 'Waits as you asked, keeping quiet hours.',
      branch: 'Splits the path on your condition.',
      create_task: 'Hands the lead to sales with a call task.',
      exit: 'Ends the journey.',
    },
    explanation: 'A draft built from your sentence. Check each step and fill in what is marked before you make it live.',
    reasons: ['Each part of your sentence became one step.', 'Only templates and forms of this brand are used.'],
    fallback: 'The test AI only knows a few words: one email step to start from.',
    notCovered: 'Most of the request',
  },
  ar: {
    name: 'رحلة مسودة من الذكاء الاصطناعي',
    why: {
      send_email: 'يرسل البريد الذي طلبته.',
      send_whatsapp: 'يرسل رسالة واتساب التي طلبتها.',
      send_sms: 'يرسل الرسالة النصية التي طلبتها.',
      wait: 'ينتظر كما طلبت، مع احترام ساعات الهدوء.',
      branch: 'يقسم المسار حسب شرطك.',
      create_task: 'يحيل العميل إلى المبيعات مع مهمة اتصال.',
      exit: 'ينهي الرحلة.',
    },
    explanation: 'مسودة مبنية من جملتك. راجع كل خطوة واملأ ما هو محدد قبل التشغيل.',
    reasons: ['أصبح كل جزء من جملتك خطوة واحدة.', 'تُستخدم قوالب ونماذج هذه العلامة التجارية فقط.'],
    fallback: 'الذكاء الاصطناعي التجريبي يعرف كلمات قليلة: خطوة بريد واحدة للبدء.',
    notCovered: 'معظم الطلب',
  },
  hi: {
    name: 'AI ड्राफ़्ट जर्नी',
    why: {
      send_email: 'आपका माँगा हुआ ईमेल भेजता है।',
      send_whatsapp: 'आपका माँगा हुआ व्हाट्सऐप संदेश भेजता है।',
      send_sms: 'आपका माँगा हुआ एसएमएस भेजता है।',
      wait: 'आपके कहे अनुसार रुकता है, शांत घंटों का ध्यान रखते हुए।',
      branch: 'आपकी शर्त पर रास्ता बाँटता है।',
      create_task: 'कॉल टास्क के साथ लीड सेल्स को देता है।',
      exit: 'जर्नी ख़त्म करता है।',
    },
    explanation: 'आपके वाक्य से बना ड्राफ़्ट। लाइव करने से पहले हर चरण देखें और चिह्नित चीज़ें भरें।',
    reasons: ['आपके वाक्य का हर हिस्सा एक चरण बना।', 'केवल इस ब्रांड के टेम्पलेट और फ़ॉर्म इस्तेमाल हुए।'],
    fallback: 'टेस्ट AI कुछ ही शब्द जानता है: शुरुआत के लिए एक ईमेल चरण।',
    notCovered: 'अनुरोध का ज़्यादातर हिस्सा',
  },
};

/** The brand's templates, forms, segments and date fields as journeys.draft lists them. */
function listed(system: string) {
  const items: Listed[] = [];
  for (const match of system.matchAll(/^- (email|sms) template id=(\S+) category=(\S+) name=("[^\n]*")$/gm)) items.push({ channel: match[1]!, id: match[2]!, category: match[3]!, name: JSON.parse(match[4]!) as string });
  for (const match of system.matchAll(/^- whatsapp template name=(\S+) language=(\S+) category=(\S+)/gm)) items.push({ channel: 'whatsapp', id: match[1]!, language: match[2]!, category: match[3]!, name: match[1]! });
  const named = (kind: string) => [...system.matchAll(new RegExp(`^- ${kind} id=(\\S+) name=("[^\\n]*")$`, 'gm'))].map((match) => ({ id: match[1]!, name: JSON.parse(match[2]!) as string }));
  const dateFields = [...system.matchAll(/^- date field key=(\S+)/gm)].map((match) => match[1]!);
  return { items, forms: named('form'), segments: named('segment'), dateFields };
}

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const HINDI_DIGITS = '०१२३४५६७८९';
const digits = (text: string) => text.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))).replace(/[०-९]/g, (d) => String(HINDI_DIGITS.indexOf(d)));

function waitOf(clause: string): Record<string, unknown> | null {
  const text = digits(clause);
  if (/يومين/.test(text)) return { mode: 'duration', amount: 2, unit: 'days', quietHours: true };
  const match = /(\d{1,3})\s*(days?|hours?|أيام|يوم|ساعات|ساعة|दिन|घंटे|घंटा)/i.exec(text);
  if (match) return { mode: 'duration', amount: Number(match[1]), unit: /hour|ساع|घंट/i.test(match[2]!) ? 'hours' : 'days', quietHours: true };
  if (/\b(a|one) day\b|يوم واحد|एक दिन/i.test(text)) return { mode: 'duration', amount: 1, unit: 'days', quietHours: true };
  return null;
}

/** The definition for the sentence (the parts it does not recognise are left out). */
export function fakeJourneyDefinition(text: string, system: string, language: Lang): { definition: Record<string, unknown>; known: boolean } {
  const { items, forms, segments, dateFields } = listed(system);
  // The listed one whose name shares a word with the clause (else the first): never an invented id.
  const pick = (list: { id: string; name: string }[], clause: string) =>
    (list.find((item) => item.name.toLowerCase().split(/\s+/).some((word) => word.length > 3 && clause.toLowerCase().includes(word))) ?? list[0])?.id ?? null;
  const clauses = digits(text)
    .replace(/<\/?data[^>]*>/g, ' ')
    .split(/[,;.،؛।\n]|\bthen\b|\band then\b|ثم|फिर/i)
    .map((clause) => clause.trim())
    .filter(Boolean);
  let trigger: Record<string, unknown> = { kind: 'manual' };
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  let tail: { id: string; branch?: 'yes' } | null = null;
  const add = (type: string, config: Record<string, unknown>) => {
    const id = `${type.replace(/_/g, '-')}-${nodes.filter((node) => node.type === type).length + 1}`;
    nodes.push({ id, type, config });
    if (tail) edges.push({ from: tail.id, to: id, ...(tail.branch ? { branch: tail.branch } : {}) });
    tail = type === 'branch' ? { id, branch: 'yes' } : { id };
    return id;
  };
  const template = (channel: string, welcome: boolean) => {
    const own = items.filter((item) => item.channel === channel && (channel !== 'whatsapp' || !item.language || item.language.startsWith(language)));
    const service = own.filter((item) => item.category === 'service' || item.category === 'utility');
    if (welcome) return service.find((item) => RE.welcome.test(item.name)) ?? service[0] ?? own[0] ?? null;
    return own.find((item) => item.category !== 'service' && item.category !== 'utility') ?? own[0] ?? null;
  };
  const send = (clause: string) => {
    const welcome = RE.welcome.test(clause);
    if (RE.whatsapp.test(clause)) {
      const found = template('whatsapp', welcome);
      return add('send_whatsapp', found ? { template: found.id, language: found.language } : { language });
    }
    if (RE.sms.test(clause)) {
      const found = template('sms', welcome);
      return add('send_sms', found ? { templateId: found.id } : {});
    }
    if (RE.email.test(clause)) {
      const found = template('email', welcome);
      return add('send_email', found ? { templateId: found.id } : {});
    }
    if (RE.sales.test(clause)) return add('create_task', { title: language === 'ar' ? 'اتصل بـ {name}' : language === 'hi' ? '{name} को कॉल करें' : 'Call {name}', dueInDays: 1 });
    return null;
  };

  for (const [index, clause] of clauses.entries()) {
    if (index === 0 || /^(when|whenever|once|عندما|حين|لما|जब)/i.test(clause)) {
      if (RE.birthday.test(clause)) {
        trigger = { kind: 'date', ...(dateFields.find((key) => /birth|anniv/.test(key)) ? { field: dateFields.find((key) => /birth|anniv/.test(key)) } : {}), time: '10:00' };
        continue;
      }
      if (RE.purchase.test(clause)) {
        trigger = { kind: 'purchase', source: 'any' };
        continue;
      }
      if (RE.form.test(clause)) {
        const form = pick(forms, clause);
        trigger = { kind: 'form_submitted', ...(form ? { formId: form } : {}) };
        continue;
      }
      if (RE.segment.test(clause)) {
        const segment = pick(segments, clause);
        trigger = { kind: 'segment_joined', ...(segment ? { segmentId: segment } : {}) };
        continue;
      }
    }
    if (RE.branch.test(clause)) {
      const score = /(\d{1,4})/.exec(clause);
      const condition = RE.score.test(clause) && score ? { kind: 'score', op: 'gte', value: Number(score[1]) } : RE.opened.test(clause) ? { kind: 'event', event: 'email_opened', happened: true } : { kind: 'event', event: 'email_clicked', happened: true };
      add('branch', { condition });
      // "if … hand to sales": the action of the same clause is the yes way.
      send(clause.replace(RE.email, '').replace(RE.whatsapp, 'whatsapp'));
      continue;
    }
    const waited = RE.wait.test(clause) || /يومين|\d/.test(clause) ? waitOf(clause) : null;
    if (waited) {
      add('wait', waited);
      continue;
    }
    send(clause);
  }
  const known = nodes.length > 0;
  if (!known) add('send_email', {});
  return { definition: { trigger, entry: { reEntry: 'never' }, goal: null, start: nodes[0]!.id, nodes, edges }, known };
}

export function fakeJourneyDraftStep(request: ProviderRequest, step: number): Record<string, unknown> {
  const language = languageOf(request);
  const text = request.messages[0]?.content ?? '';
  const { definition, known } = fakeJourneyDefinition(text.replace(/^The request of [^\n]*\n/, ''), request.system, language);
  const last = request.messages.at(-1)?.content ?? '';
  // A word-like marker could be masked as a contact name another test made, so the marker has digits.
  if (/zz7-recovery/i.test(text)) {
    // Step 1: a step type that does not exist; step 2: corrected only when the feedback names it.
    if (step === 1) return { action: 'tool', tool: 'journeys.draft', input: { definition: { ...definition, nodes: [...(definition.nodes as Node[]).slice(0, -1), { ...(definition.nodes as Node[]).at(-1)!, type: 'send_fax' }] } } };
    if (step === 2) return { action: 'tool', tool: 'journeys.draft', input: { definition: /nodes\.\d+\.type/.test(last) ? definition : { ...definition, nodes: [] } } };
  } else if (step === 1) return { action: 'tool', tool: 'journeys.draft', input: { definition } };
  const words = WORDS[language];
  return {
    action: 'final',
    answer: {
      name: words.name,
      definition,
      steps: (definition.nodes as Node[]).map((node) => ({ id: node.id, why: words.why[node.type] ?? words.why.send_email })),
      explanation: known ? words.explanation : words.fallback,
      confidence: known ? 0.82 : 0.45,
      reasons: words.reasons,
      notCovered: known ? [] : [words.notCovered],
    },
  };
}
