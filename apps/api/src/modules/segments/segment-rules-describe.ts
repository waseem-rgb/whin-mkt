// M01-07: a rule document in plain words, in English, Arabic or Hindi ("City is “Dubai” and bought
// at least 2 times"). Used by the Audience agent's draft tool and shown on the draft card, so a
// person can check what the AI built without reading JSON.
import type { Language } from '../../errors/messages.js';
import type { Condition, RuleDocument, RuleGroup } from './segment-rules.js';

type Words = {
  fields: Record<string, string>;
  events: Record<string, string>;
  purposes: Record<string, string>;
  statuses: Record<string, string>;
  ops: Record<string, string>;
  and: string;
  or: string;
  did: string;
  didNot: string;
  times: string;
  lastDays: string;
  /** M21-06: minute window, page path, event name and property. */
  realtime: { lastMinutes: string; path: string; name: string; property: string };
  between: string;
  ever: string;
  amount: string;
  channel: string;
  consent: string;
  inList: string;
  notInList: string;
  empty: string;
  survey: { did: string; didNot: string; category: string; notCategory: string; answer: string; categories: Record<string, string> };
  score: { band: string; atLeast: string; atMost: string; models: Record<string, string>; bands: Record<string, string> };
  /** M24-07 */
  prediction: { clvBand: string; clvAtLeast: string; clvAtMost: string; aliveAtLeast: string; aliveAtMost: string; within: string; overdue: string; discount: string; channel: string; affinity: string; bands: Record<string, string>; channels: Record<string, string> };
  account: { inAccount: string; notInAccount: string; scoreAtLeast: string; scoreAtMost: string; industry: string; size: string; role: string; sizes: Record<string, string>; roles: Record<string, string> };
};

const WORDS: Record<Language, Words> = {
  en: {
    fields: { name: 'Name', email_domain: 'Email domain', city: 'City', company: 'Company', source: 'Source', country: 'Country', phone_country: 'Phone country', language: 'Language', owner: 'Owner', brand: 'Brand', tags: 'Tags', created_at: 'Added', updated_at: 'Last updated' },
    events: { purchase: 'bought', message_opened: 'opened a message', message_clicked: 'clicked a message', message_sent: 'was sent a message', message_delivered: 'got a message', page_visit: 'visited a page', page_view: 'viewed a page', site_event: 'did a website or app event', form_submitted: 'sent a form' },
    purposes: { email: 'Email', whatsapp: 'WhatsApp', sms: 'SMS', calls: 'Calls', profiling: 'Profiling' },
    statuses: { given: 'given', withdrawn: 'withdrawn', objected: 'objected', none: 'never asked' },
    ops: {
      equals: 'is', not_equals: 'is not', contains: 'contains', not_contains: 'does not contain', starts_with: 'starts with', in: 'is one of', not_in: 'is not one of',
      is_empty: 'is empty', is_not_empty: 'is filled in', has_any: 'has any of', has_all: 'has all of', has_none: 'has none of', before: 'before', after: 'after', between: 'between',
      within_last_days: 'in the last {n} days', more_than_days_ago: 'more than {n} days ago', eq: '=', neq: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤',
    },
    and: ' and ', or: ' or ', did: '{event} at least {n} times', didNot: 'not {event}', times: '', lastDays: ' in the last {n} days', realtime: { lastMinutes: ' in the last {n} minutes', path: ' (page starting “{path}”)', name: ' named “{name}”', property: ' with {key} = “{value}”' }, between: ' between {from} and {to}', ever: '', amount: ', spending at least {amount}', channel: ' by {channel}',
    consent: '{purpose} consent {status}', inList: 'in “{name}”', notInList: 'not in “{name}”', empty: 'everyone',
    survey: { did: 'answered a survey', didNot: 'did not answer a survey', category: 'latest survey answer is {category}', notCategory: 'latest survey answer is not {category}', answer: 'answered {answer} to {question}', categories: { promoter: 'promoter', passive: 'passive', detractor: 'detractor' } },
    prediction: { clvBand: 'lifetime value is {band}', clvAtLeast: '12-month value at least {n}', clvAtMost: '12-month value at most {n}', aliveAtLeast: 'chance still active at least {n}%', aliveAtMost: 'chance still active at most {n}%', within: 'next purchase due within {n} days', overdue: 'next purchase overdue', discount: 'buys {band} on discount', channel: 'best channel is {list}', affinity: 'likely to want “{product}”', bands: { top: 'top', middle: 'middle', low: 'low', high: 'mostly', medium: 'sometimes' }, channels: { email: 'Email', whatsapp: 'WhatsApp', sms: 'SMS', push: 'Push' } },
    score: { band: '{model} score is {band}', atLeast: '{model} score at least {n}', atMost: '{model} score at most {n}', models: { conversion: 'Conversion', churn: 'Churn' }, bands: { high: 'high', medium: 'medium', low: 'low' } },
    account: {
      inAccount: 'is in a B2B account',
      notInAccount: 'is not in a B2B account',
      scoreAtLeast: 'account score at least {n}',
      scoreAtMost: 'account score at most {n}',
      industry: 'account industry is {list}',
      size: 'account size is {list}',
      role: 'committee role is {list}',
      sizes: { '1_10': '1–10', '11_50': '11–50', '51_200': '51–200', '201_1000': '201–1,000', '1001_5000': '1,001–5,000', '5001_plus': '5,001+' },
      roles: { decision_maker: 'decision maker', champion: 'champion', influencer: 'influencer', user: 'user', blocker: 'blocker', unknown: 'unknown' },
    },
  },
  ar: {
    fields: { name: 'الاسم', email_domain: 'نطاق البريد', city: 'المدينة', company: 'الشركة', source: 'المصدر', country: 'الدولة', phone_country: 'دولة الهاتف', language: 'اللغة', owner: 'المسؤول', brand: 'العلامة التجارية', tags: 'الوسوم', created_at: 'تاريخ الإضافة', updated_at: 'آخر تحديث' },
    events: { purchase: 'اشترى', message_opened: 'فتح رسالة', message_clicked: 'نقر على رسالة', message_sent: 'أُرسلت إليه رسالة', message_delivered: 'وصلته رسالة', page_visit: 'زار صفحة', page_view: 'شاهد صفحة', site_event: 'قام بحدث في الموقع أو التطبيق', form_submitted: 'أرسل نموذجًا' },
    purposes: { email: 'البريد الإلكتروني', whatsapp: 'واتساب', sms: 'الرسائل النصية', calls: 'المكالمات', profiling: 'التحليل' },
    statuses: { given: 'ممنوحة', withdrawn: 'مسحوبة', objected: 'مرفوضة', none: 'لم تُطلب' },
    ops: {
      equals: 'هي', not_equals: 'ليست', contains: 'تحتوي على', not_contains: 'لا تحتوي على', starts_with: 'تبدأ بـ', in: 'إحدى', not_in: 'ليست إحدى',
      is_empty: 'فارغة', is_not_empty: 'معبأة', has_any: 'تتضمن أيًا من', has_all: 'تتضمن كل', has_none: 'لا تتضمن أيًا من', before: 'قبل', after: 'بعد', between: 'بين',
      within_last_days: 'خلال آخر {n} يومًا', more_than_days_ago: 'قبل أكثر من {n} يومًا', eq: '=', neq: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤',
    },
    and: ' و', or: ' أو ', did: '{event} {n} مرات على الأقل', didNot: 'لم {event}', times: '', lastDays: ' خلال آخر {n} يومًا', realtime: { lastMinutes: ' خلال آخر {n} دقيقة', path: ' (صفحة تبدأ بـ «{path}»)', name: ' باسم «{name}»', property: ' حيث {key} = «{value}»' }, between: ' بين {from} و{to}', ever: '', amount: '، بإنفاق {amount} على الأقل', channel: ' عبر {channel}',
    consent: 'موافقة {purpose} {status}', inList: 'ضمن «{name}»', notInList: 'ليس ضمن «{name}»', empty: 'الجميع',
    survey: { did: 'أجاب عن استبيان', didNot: 'لم يُجب عن استبيان', category: 'آخر إجابة استبيان: {category}', notCategory: 'آخر إجابة استبيان ليست {category}', answer: 'أجاب {answer} على {question}', categories: { promoter: 'مروّج', passive: 'محايد', detractor: 'منتقد' } },
    prediction: { clvBand: 'القيمة الدائمة {band}', clvAtLeast: 'قيمة 12 شهرًا {n} على الأقل', clvAtMost: 'قيمة 12 شهرًا {n} على الأكثر', aliveAtLeast: 'فرصة بقائه نشطًا {n}٪ على الأقل', aliveAtMost: 'فرصة بقائه نشطًا {n}٪ على الأكثر', within: 'الشراء التالي مستحق خلال {n} يومًا', overdue: 'الشراء التالي متأخر', discount: 'يشتري بخصم {band}', channel: 'أفضل قناة هي {list}', affinity: 'يرجح أن يريد «{product}»', bands: { top: 'الأعلى', middle: 'المتوسطة', low: 'المنخفضة', high: 'غالبًا', medium: 'أحيانًا' }, channels: { email: 'البريد الإلكتروني', whatsapp: 'واتساب', sms: 'رسائل SMS', push: 'الإشعارات' } },
    score: { band: 'درجة {model} {band}', atLeast: 'درجة {model} {n} على الأقل', atMost: 'درجة {model} {n} على الأكثر', models: { conversion: 'الشراء', churn: 'المغادرة' }, bands: { high: 'مرتفعة', medium: 'متوسطة', low: 'منخفضة' } },
    account: {
      inAccount: 'ضمن حساب شركة',
      notInAccount: 'ليس ضمن حساب شركة',
      scoreAtLeast: 'درجة الحساب {n} على الأقل',
      scoreAtMost: 'درجة الحساب {n} على الأكثر',
      industry: 'قطاع الحساب {list}',
      size: 'حجم الحساب {list}',
      role: 'دوره في لجنة الشراء {list}',
      sizes: { '1_10': '1–10', '11_50': '11–50', '51_200': '51–200', '201_1000': '201–1,000', '1001_5000': '1,001–5,000', '5001_plus': '5,001+' },
      roles: { decision_maker: 'صاحب القرار', champion: 'مناصر', influencer: 'مؤثر', user: 'مستخدم', blocker: 'معارض', unknown: 'غير معروف' },
    },
  },
  hi: {
    fields: { name: 'नाम', email_domain: 'ईमेल डोमेन', city: 'शहर', company: 'कंपनी', source: 'स्रोत', country: 'देश', phone_country: 'फ़ोन का देश', language: 'भाषा', owner: 'ज़िम्मेदार व्यक्ति', brand: 'ब्रांड', tags: 'टैग', created_at: 'जोड़ने की तारीख़', updated_at: 'आख़िरी बदलाव' },
    events: { purchase: 'ख़रीदारी की', message_opened: 'संदेश खोला', message_clicked: 'संदेश पर क्लिक किया', message_sent: 'संदेश भेजा गया', message_delivered: 'संदेश मिला', page_visit: 'पेज देखा', page_view: 'पेज देखा', site_event: 'वेबसाइट या ऐप पर कोई इवेंट किया', form_submitted: 'फ़ॉर्म भेजा' },
    purposes: { email: 'ईमेल', whatsapp: 'WhatsApp', sms: 'SMS', calls: 'कॉल', profiling: 'प्रोफ़ाइलिंग' },
    statuses: { given: 'दी गई', withdrawn: 'वापस ली गई', objected: 'आपत्ति', none: 'कभी नहीं पूछी गई' },
    ops: {
      equals: 'है', not_equals: 'नहीं है', contains: 'में शामिल है', not_contains: 'में शामिल नहीं है', starts_with: 'से शुरू होता है', in: 'इनमें से एक है', not_in: 'इनमें से कोई नहीं है',
      is_empty: 'ख़ाली है', is_not_empty: 'भरा है', has_any: 'में से कोई है', has_all: 'सभी हैं', has_none: 'में से कोई नहीं है', before: 'से पहले', after: 'के बाद', between: 'के बीच',
      within_last_days: 'पिछले {n} दिनों में', more_than_days_ago: '{n} दिन से ज़्यादा पहले', eq: '=', neq: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤',
    },
    and: ' और ', or: ' या ', did: 'कम से कम {n} बार {event}', didNot: '{event} नहीं', times: '', lastDays: ' पिछले {n} दिनों में', realtime: { lastMinutes: ' पिछले {n} मिनट में', path: ' (“{path}” से शुरू होने वाला पेज)', name: ' जिसका नाम “{name}” है', property: ' जहाँ {key} = “{value}”' }, between: ' {from} और {to} के बीच', ever: '', amount: ', कम से कम {amount} ख़र्च', channel: ' {channel} पर',
    consent: '{purpose} सहमति {status}', inList: '“{name}” में', notInList: '“{name}” में नहीं', empty: 'सभी',
    survey: { did: 'सर्वे का जवाब दिया', didNot: 'सर्वे का जवाब नहीं दिया', category: 'आख़िरी सर्वे जवाब: {category}', notCategory: 'आख़िरी सर्वे जवाब {category} नहीं है', answer: '{question} का जवाब {answer} दिया', categories: { promoter: 'प्रमोटर', passive: 'पैसिव', detractor: 'डिट्रैक्टर' } },
    prediction: { clvBand: 'लाइफ़टाइम वैल्यू {band} है', clvAtLeast: '12 महीने का मूल्य कम से कम {n}', clvAtMost: '12 महीने का मूल्य ज़्यादा से ज़्यादा {n}', aliveAtLeast: 'सक्रिय रहने की संभावना कम से कम {n} प्रतिशत', aliveAtMost: 'सक्रिय रहने की संभावना ज़्यादा से ज़्यादा {n} प्रतिशत', within: 'अगली ख़रीद {n} दिनों के भीतर', overdue: 'अगली ख़रीद में देर', discount: '{band} छूट पर ख़रीदता है', channel: 'सबसे अच्छा चैनल {list} है', affinity: '“{product}” चाहने की संभावना', bands: { top: 'ऊँची', middle: 'मध्यम', low: 'कम', high: 'ज़्यादातर', medium: 'कभी-कभी' }, channels: { email: 'ईमेल', whatsapp: 'व्हाट्सऐप', sms: 'एसएमएस', push: 'पुश' } },
    score: { band: '{model} स्कोर {band} है', atLeast: '{model} स्कोर कम से कम {n}', atMost: '{model} स्कोर ज़्यादा से ज़्यादा {n}', models: { conversion: 'ख़रीद', churn: 'छोड़ने का जोखिम' }, bands: { high: 'ऊँचा', medium: 'मध्यम', low: 'कम' } },
    account: {
      inAccount: 'किसी B2B अकाउंट में है',
      notInAccount: 'किसी B2B अकाउंट में नहीं है',
      scoreAtLeast: 'अकाउंट स्कोर कम से कम {n}',
      scoreAtMost: 'अकाउंट स्कोर ज़्यादा से ज़्यादा {n}',
      industry: 'अकाउंट का उद्योग {list} है',
      size: 'अकाउंट का आकार {list} है',
      role: 'ख़रीद समिति में भूमिका {list} है',
      sizes: { '1_10': '1–10', '11_50': '11–50', '51_200': '51–200', '201_1000': '201–1,000', '1001_5000': '1,001–5,000', '5001_plus': '5,001+' },
      roles: { decision_maker: 'निर्णयकर्ता', champion: 'समर्थक', influencer: 'प्रभावक', user: 'उपयोगकर्ता', blocker: 'विरोधी', unknown: 'अज्ञात' },
    },
  },
};

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));
let marks = ['“', '”'];
const quoted = (value: unknown) => (Array.isArray(value) ? value.map((item) => `${marks[0]}${String(item)}${marks[1]}`).join(', ') : typeof value === 'object' && value !== null ? '' : `${marks[0]}${String(value)}${marks[1]}`);

function condition(rule: Condition, words: Words, names: Map<string, string>, customLabels: Map<string, string>): string {
  switch (rule.type) {
    case 'field':
    case 'custom': {
      const label = rule.type === 'field' ? (words.fields[rule.field] ?? rule.field) : (customLabels.get(rule.key) ?? rule.key);
      const op = words.ops[rule.operator] ?? rule.operator;
      if (rule.operator === 'within_last_days' || rule.operator === 'more_than_days_ago') return `${label} ${fill(op, { n: Number(rule.value) })}`;
      if (rule.operator === 'between') {
        const range = rule.value as { from: string; to: string };
        return `${label} ${op} ${range.from} – ${range.to}`;
      }
      if (rule.operator === 'is_empty' || rule.operator === 'is_not_empty') return `${label} ${op}`;
      return `${label} ${op} ${quoted(rule.value)}`;
    }
    case 'event': {
      const event = words.events[rule.event] ?? rule.event;
      let text = rule.did ? fill(words.did, { event, n: rule.atLeast ?? 1 }) : fill(words.didNot, { event });
      if (rule.channel) text += fill(words.channel, { channel: words.purposes[rule.channel] ?? rule.channel });
      if (rule.name) text += fill(words.realtime.name, { name: rule.name });
      if (rule.pathStartsWith) text += fill(words.realtime.path, { path: rule.pathStartsWith });
      if (rule.property) text += fill(words.realtime.property, { key: rule.property.key, value: String(rule.property.value) });
      if (rule.lastMinutes) text += fill(words.realtime.lastMinutes, { n: rule.lastMinutes });
      else if (rule.lastDays) text += fill(words.lastDays, { n: rule.lastDays });
      else if (rule.from || rule.to) text += fill(words.between, { from: rule.from ?? '…', to: rule.to ?? '…' });
      if (rule.amountAtLeast) text += fill(words.amount, { amount: rule.amountAtLeast });
      return text;
    }
    case 'consent':
      return fill(words.consent, { purpose: words.purposes[rule.purpose] ?? rule.purpose, status: words.statuses[rule.status] ?? rule.status });
    case 'member':
      return fill(rule.member ? words.inList : words.notInList, { name: names.get(rule.of.toLowerCase()) ?? rule.of });
    case 'survey': {
      let text: string;
      if (rule.category) text = fill(rule.did ? words.survey.category : words.survey.notCategory, { category: rule.category.map((one) => words.survey.categories[one] ?? one).join(words.or) });
      else if (rule.question) text = fill(words.survey.answer, { answer: quoted(rule.answer), question: rule.question });
      else text = rule.did ? words.survey.did : words.survey.didNot;
      if (rule.lastDays) text += fill(words.lastDays, { n: rule.lastDays });
      return text;
    }
    case 'account': {
      if (rule.inAccount === false) return words.account.notInAccount;
      const parts = [words.account.inAccount];
      const list = (items: string[], names: Record<string, string>) => items.map((one) => names[one] ?? one).join(words.or);
      if (rule.scoreAtLeast !== undefined) parts.push(fill(words.account.scoreAtLeast, { n: rule.scoreAtLeast }));
      if (rule.scoreAtMost !== undefined) parts.push(fill(words.account.scoreAtMost, { n: rule.scoreAtMost }));
      if (rule.industry) parts.push(fill(words.account.industry, { list: rule.industry.map(quoted).join(words.or) }));
      if (rule.size) parts.push(fill(words.account.size, { list: list(rule.size, words.account.sizes) }));
      if (rule.role) parts.push(fill(words.account.role, { list: list(rule.role, words.account.roles) }));
      return parts.join(words.and);
    }
    case 'prediction': {
      const w = words.prediction;
      const bands = (rule.band ?? []).map((one) => w.bands[one] ?? one).join(words.or);
      const parts: string[] = [];
      if (rule.measure === 'clv') {
        if (rule.band) parts.push(fill(w.clvBand, { band: bands }));
        if (rule.atLeast !== undefined) parts.push(fill(w.clvAtLeast, { n: rule.atLeast }));
        if (rule.atMost !== undefined) parts.push(fill(w.clvAtMost, { n: rule.atMost }));
      } else if (rule.measure === 'p_alive') {
        if (rule.atLeast !== undefined) parts.push(fill(w.aliveAtLeast, { n: rule.atLeast }));
        if (rule.atMost !== undefined) parts.push(fill(w.aliveAtMost, { n: rule.atMost }));
      } else if (rule.measure === 'next_purchase') parts.push(rule.overdue ? w.overdue : fill(w.within, { n: rule.withinDays ?? 0 }));
      else if (rule.measure === 'discount') parts.push(fill(w.discount, { band: bands }));
      else if (rule.measure === 'best_channel') parts.push(fill(w.channel, { list: (rule.channel ?? []).map((one) => w.channels[one] ?? one).join(words.or) }));
      else parts.push(fill(w.affinity, { product: rule.product ?? '' }));
      return parts.join(words.and);
    }
    case 'score': {
      const model = words.score.models[rule.model] ?? rule.model;
      const parts: string[] = [];
      if (rule.band) parts.push(fill(words.score.band, { model, band: rule.band.map((one) => words.score.bands[one] ?? one).join(words.or) }));
      if (rule.atLeast !== undefined) parts.push(fill(words.score.atLeast, { model, n: rule.atLeast }));
      if (rule.atMost !== undefined) parts.push(fill(words.score.atMost, { model, n: rule.atMost }));
      return parts.join(words.and);
    }
  }
}

function group(node: RuleGroup, words: Words, names: Map<string, string>, customLabels: Map<string, string>, nested: boolean): string {
  const parts = node.rules.map((rule) => ('op' in rule ? group(rule, words, names, customLabels, true) : condition(rule, words, names, customLabels)));
  const text = parts.join(node.op === 'and' ? words.and : words.or);
  return nested && parts.length > 1 ? `(${text})` : text;
}

/** The rules in plain words (a checked document). */
export function describeRules(rules: RuleDocument, language: Language, context: { references?: { id: string; name: string }[]; customFields?: { key: string; label: string }[] } = {}): string {
  const words = WORDS[language];
  // Arabic quotes with « », which read the right way round in right-to-left text.
  marks = language === 'ar' ? ['«', '»'] : ['“', '”'];
  const names = new Map((context.references ?? []).map((item) => [item.id.toLowerCase(), item.name]));
  const labels = new Map((context.customFields ?? []).map((item) => [item.key, item.label]));
  return rules.root.rules.length ? group(rules.root, words, names, labels, false) : words.empty;
}
