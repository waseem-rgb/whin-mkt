// M25-02: the semantic layer of Ask your data. Every metric the AI may use is defined once here:
// its name and meaning in EN / AR / HI, the formula in words, its unit, the dimensions it can be
// split by, and the SQL that computes it from the contact-free insights views (migration
// 1771800000100). The AI never writes these numbers: it only picks a plan (metric, period,
// grouping, filters, comparison); `composeQuery` turns the plan into one parameterised SELECT.
//  - Money is never added across currencies: money metrics are split by currency, or (cost per
//    lead, ROAS) use the company's own currency only (WD-87).
//  - Money metrics need budget:view; Agency members only see their own brands (the brand filter
//    is always part of the SQL, never left to the model).
//  - Revenue is the amount typed on "Won" (WHIN-MKT), counted on the lead's creation date like the
//    lead ROI report's cohort. WHIN-Finance invoices are not read here (WD-236).
import type { Language } from '../../errors/messages.js';

export type Lang = Language;
type Words = Record<Lang, string>;

export const VIEWS = ['leads', 'spend', 'email_messages', 'whatsapp_messages', 'campaigns', 'brands'] as const;
export type ViewName = (typeof VIEWS)[number];

export const DIMENSIONS = ['brand', 'campaign', 'source', 'channel', 'country', 'day', 'week', 'month'] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export const TIME_DIMENSIONS: readonly Dimension[] = ['day', 'week', 'month'];

export const PERIOD_CODES = ['today', 'yesterday', 'last_7_days', 'last_30_days', 'last_90_days', 'this_week', 'last_week', 'this_month', 'last_month', 'this_year', 'last_year', 'last_n_days', 'range'] as const;
export type PeriodCode = (typeof PERIOD_CODES)[number];
export type Period = { code: Exclude<PeriodCode, 'last_n_days' | 'range'> } | { code: 'last_n_days'; days: number } | { code: 'range'; from: string; to: string };

export type Filters = { brand?: string; campaign?: string; source?: string; channel?: string };
export const FILTER_KEYS = ['brand', 'campaign', 'source', 'channel'] as const;

/** A question, as the AI understood it. Only these fields; every one is checked by `readPlan`. */
export type Plan = { metric: MetricKey; period: Period; groupBy: Dimension | null; compare: boolean; filters: Filters; top: number | null };

type TimeKind = 'instant' | 'date' | 'span';
type ViewDef = { time: { kind: TimeKind; column: string; endColumn?: string }; dims: Partial<Record<Dimension, string>>; currency?: string };

/** What each view offers. Column names are fixed text, never from the model. */
const VIEW_DEFS: Record<Exclude<ViewName, 'brands'>, ViewDef> = {
  leads: { time: { kind: 'instant', column: 'created_at' }, dims: { brand: 't.brand_id::text', campaign: 't.campaign_id::text', source: 't.source', channel: 't.channel', country: 't.country' }, currency: 't.won_currency' },
  spend: { time: { kind: 'date', column: 'entry_date' }, dims: { brand: 't.brand_id::text', campaign: 't.campaign_id::text', channel: 't.channel' }, currency: 't.currency' },
  email_messages: { time: { kind: 'instant', column: 'sent_at' }, dims: { brand: 't.brand_id::text', campaign: 't.campaign_id::text' } },
  whatsapp_messages: { time: { kind: 'instant', column: 'created_at' }, dims: { brand: 't.brand_id::text', campaign: 't.campaign_id::text' } },
  campaigns: { time: { kind: 'span', column: 'starts_on', endColumn: 'ends_on' }, dims: { brand: 't.brand_id::text' }, currency: 't.currency' },
};

type Part = { view: Exclude<ViewName, 'brands'>; expr: string; where?: string };

export type MetricDef = {
  key: string;
  unit: 'count' | 'money' | 'percent' | 'ratio';
  money: boolean;
  /** none: no currency; row: one value per currency; company: the company's currency only. */
  currency: 'none' | 'row' | 'company';
  /** Adds up across groups (a count or an amount; not a rate). */
  additive: boolean;
  parts: readonly [Part] | readonly [Part, Part];
  /** Two parts: a over b, rounded. */
  combine?: { kind: 'ratio'; decimals: number };
  name: Words;
  meaning: Words;
  formula: Words;
  /** Words people use for it (the fake provider and the model's prompt read them). */
  words: Record<Lang, readonly string[]>;
};

const pct = (numerator: string, denominator: string) => `round(100.0 * ${numerator} / nullif(${denominator}, 0), 1)`;

/** The metrics, most specific first (the question reader tries them in this order). */
export const METRICS = [
  {
    key: 'cost_per_lead',
    unit: 'money',
    money: true,
    currency: 'company',
    additive: false,
    parts: [{ view: 'spend', expr: 'sum(t.amount)', where: 't.currency = {currency}' }, { view: 'leads', expr: 'count(*)' }],
    combine: { kind: 'ratio', decimals: 2 },
    name: { en: 'Cost per lead', ar: 'تكلفة العميل المحتمل', hi: 'प्रति लीड लागत' },
    meaning: { en: 'What one lead cost: spend in the company currency divided by the leads of the same period.', ar: 'كم كلّف العميل المحتمل الواحد: الإنفاق بعملة الشركة مقسومًا على عدد العملاء المحتملين في الفترة نفسها.', hi: 'एक लीड कितने की पड़ी: कंपनी की मुद्रा में खर्च को उसी अवधि की लीड से भाग।' },
    formula: { en: 'Spend (company currency) ÷ leads', ar: 'الإنفاق (بعملة الشركة) ÷ العملاء المحتملون', hi: 'खर्च (कंपनी की मुद्रा) ÷ लीड' },
    words: { en: ['cost per lead', 'cpl', 'cost of a lead', 'cost per enquiry', 'lead cost'], hi: ['प्रति लीड लागत', 'लीड की लागत', 'प्रति लीड खर्च', 'lead ki cost', 'per lead kharch'], ar: ['تكلفة العميل المحتمل', 'التكلفة لكل عميل', 'تكلفة كل عميل', 'تكلفة العميل'] },
  },
  {
    key: 'roas',
    unit: 'ratio',
    money: true,
    currency: 'company',
    additive: false,
    parts: [{ view: 'leads', expr: 'coalesce(sum(t.won_amount) FILTER (WHERE t.won), 0)', where: 't.won AND t.won_currency = {currency}' }, { view: 'spend', expr: 'sum(t.amount)', where: 't.currency = {currency}' }],
    combine: { kind: 'ratio', decimals: 2 },
    name: { en: 'Return on ad spend (ROAS)', ar: 'العائد على الإنفاق (ROAS)', hi: 'खर्च पर रिटर्न (ROAS)' },
    meaning: { en: 'Revenue won for every 1 spent, in the company currency.', ar: 'الإيراد المكسوب مقابل كل وحدة إنفاق، بعملة الشركة.', hi: 'हर 1 के खर्च पर जीता गया राजस्व, कंपनी की मुद्रा में।' },
    formula: { en: 'Revenue ÷ spend (company currency)', ar: 'الإيرادات ÷ الإنفاق (بعملة الشركة)', hi: 'राजस्व ÷ खर्च (कंपनी की मुद्रा)' },
    words: { en: ['roas', 'return on ad spend', 'return on spend'], hi: ['रोआस', 'खर्च पर रिटर्न', 'roas'], ar: ['العائد على الإنفاق', 'العائد على الإنفاق الإعلاني', 'roas'] },
  },
  {
    key: 'email_open_rate',
    unit: 'percent',
    money: false,
    currency: 'none',
    additive: false,
    parts: [{ view: 'email_messages', expr: pct('count(*) FILTER (WHERE t.opened)', 'count(*)') }],
    name: { en: 'Email open rate', ar: 'معدل فتح البريد', hi: 'ईमेल ओपन रेट' },
    meaning: { en: 'Share of the emails sent in the period that were opened.', ar: 'نسبة رسائل البريد المرسلة في الفترة التي فُتحت.', hi: 'अवधि में भेजे गए ईमेल में से कितने प्रतिशत खोले गए।' },
    formula: { en: 'Opened emails ÷ sent emails × 100', ar: 'الرسائل المفتوحة ÷ الرسائل المرسلة × 100', hi: 'खोले गए ईमेल ÷ भेजे गए ईमेल × 100' },
    words: { en: ['open rate', 'email opens', 'opened'], hi: ['ओपन रेट', 'खुलने की दर', 'ईमेल खोले', 'open rate'], ar: ['معدل فتح', 'معدل الفتح', 'فتح البريد'] },
  },
  {
    key: 'email_click_rate',
    unit: 'percent',
    money: false,
    currency: 'none',
    additive: false,
    parts: [{ view: 'email_messages', expr: pct('count(*) FILTER (WHERE t.clicked)', 'count(*)') }],
    name: { en: 'Email click rate', ar: 'معدل النقر في البريد', hi: 'ईमेल क्लिक रेट' },
    meaning: { en: 'Share of the emails sent in the period in which a link was clicked.', ar: 'نسبة رسائل البريد المرسلة في الفترة التي نُقر فيها على رابط.', hi: 'अवधि में भेजे गए ईमेल में से कितनों में लिंक क्लिक हुआ।' },
    formula: { en: 'Clicked emails ÷ sent emails × 100', ar: 'الرسائل التي نُقر فيها ÷ الرسائل المرسلة × 100', hi: 'क्लिक हुए ईमेल ÷ भेजे गए ईमेल × 100' },
    words: { en: ['click rate', 'click-through', 'ctr', 'clicks'], hi: ['क्लिक रेट', 'क्लिक दर', 'क्लिक'], ar: ['معدل النقر', 'النقرات', 'نسبة النقر'] },
  },
  {
    key: 'whatsapp_read_rate',
    unit: 'percent',
    money: false,
    currency: 'none',
    additive: false,
    parts: [{ view: 'whatsapp_messages', expr: pct('count(*) FILTER (WHERE t.read)', 'count(*)') }],
    name: { en: 'WhatsApp read rate', ar: 'معدل قراءة واتساب', hi: 'व्हाट्सऐप रीड रेट' },
    meaning: { en: 'Share of the WhatsApp campaign messages sent in the period that were read.', ar: 'نسبة رسائل حملات واتساب المرسلة في الفترة التي قُرئت.', hi: 'अवधि में भेजे गए व्हाट्सऐप अभियान संदेशों में से कितने पढ़े गए।' },
    formula: { en: 'Read messages ÷ sent messages × 100', ar: 'الرسائل المقروءة ÷ الرسائل المرسلة × 100', hi: 'पढ़े गए संदेश ÷ भेजे गए संदेश × 100' },
    words: { en: ['whatsapp read rate', 'read rate'], hi: ['पढ़ने की दर', 'रीड रेट', 'read rate'], ar: ['معدل قراءة', 'معدل القراءة'] },
  },
  {
    key: 'mql_to_sql_rate',
    unit: 'percent',
    money: false,
    currency: 'none',
    additive: false,
    parts: [{ view: 'leads', expr: pct('count(*) FILTER (WHERE t.sql)', 'count(*) FILTER (WHERE t.mql)') }],
    name: { en: 'MQL to SQL rate', ar: 'معدل التحول من مؤهل تسويقيًا إلى جاهز للمبيعات', hi: 'MQL से SQL दर' },
    meaning: { en: 'Share of the period\'s marketing-qualified leads that became sales-ready.', ar: 'نسبة العملاء المؤهلين تسويقيًا في الفترة الذين أصبحوا جاهزين للمبيعات.', hi: 'अवधि की मार्केटिंग-योग्य लीड में से कितनी बिक्री के लिए तैयार हुईं।' },
    formula: { en: 'SQLs ÷ MQLs × 100 (leads created in the period)', ar: 'الجاهزون للمبيعات ÷ المؤهلون تسويقيًا × 100', hi: 'SQL ÷ MQL × 100 (अवधि में बनी लीड)' },
    words: { en: ['mql to sql conversion', 'mql to sql', 'mql-to-sql', 'qualification rate'], hi: ['एमक्यूएल से एसक्यूएल', 'mql se sql'], ar: ['معدل التحول إلى جاهز للمبيعات', 'من مؤهل إلى جاهز'] },
  },
  {
    key: 'win_rate',
    unit: 'percent',
    money: false,
    currency: 'none',
    additive: false,
    parts: [{ view: 'leads', expr: pct('count(*) FILTER (WHERE t.won)', 'count(*)') }],
    name: { en: 'Win rate', ar: 'معدل الفوز', hi: 'जीत दर' },
    meaning: { en: 'Share of the period\'s leads that were won.', ar: 'نسبة العملاء المحتملين في الفترة الذين تم كسبهم.', hi: 'अवधि की लीड में से कितनी जीती गईं।' },
    formula: { en: 'Won ÷ leads × 100 (leads created in the period)', ar: 'المكسوبة ÷ العملاء المحتملون × 100', hi: 'जीती गई ÷ लीड × 100 (अवधि में बनी लीड)' },
    words: { en: ['win rate', 'conversion rate', 'close rate', 'lead conversion'], hi: ['जीत दर', 'विन रेट', 'कन्वर्ज़न रेट', 'win rate'], ar: ['معدل الفوز', 'معدل التحويل', 'نسبة الفوز'] },
  },
  {
    key: 'revenue',
    unit: 'money',
    money: true,
    currency: 'row',
    additive: true,
    parts: [{ view: 'leads', expr: 'round(coalesce(sum(t.won_amount), 0), 2)', where: 't.won AND t.won_amount IS NOT NULL' }],
    name: { en: 'Revenue', ar: 'الإيرادات', hi: 'राजस्व' },
    meaning: { en: 'The amounts typed on won deals of the period\'s leads, per currency.', ar: 'المبالغ المسجلة على الصفقات المكسوبة من عملاء الفترة، لكل عملة.', hi: 'अवधि की लीड की जीती गई डील पर दर्ज राशि, हर मुद्रा में अलग।' },
    formula: { en: 'Sum of won amounts, per currency', ar: 'مجموع مبالغ الصفقات المكسوبة، لكل عملة', hi: 'जीती गई राशियों का जोड़, हर मुद्रा में' },
    words: { en: ['revenue', 'income', 'sales value', 'earned', 'earnings'], hi: ['राजस्व', 'आय', 'कमाई', 'रेवेन्यू', 'revenue', 'kamai'], ar: ['الإيرادات', 'إيرادات', 'الدخل', 'الإيراد'] },
  },
  {
    key: 'spend',
    unit: 'money',
    money: true,
    currency: 'row',
    additive: true,
    parts: [{ view: 'spend', expr: 'round(sum(t.amount), 2)' }],
    name: { en: 'Spend', ar: 'الإنفاق', hi: 'खर्च' },
    meaning: { en: 'Actual marketing spend entered or imported for the period, per currency.', ar: 'الإنفاق التسويقي الفعلي المسجل أو المستورد للفترة، لكل عملة.', hi: 'अवधि का असली मार्केटिंग खर्च (दर्ज या आयात किया), हर मुद्रा में अलग।' },
    formula: { en: 'Sum of actual spend entries, per currency', ar: 'مجموع قيود الإنفاق الفعلي، لكل عملة', hi: 'असली खर्च प्रविष्टियों का जोड़, हर मुद्रा में' },
    words: { en: ['spend', 'spent', 'spending', 'cost', 'costs', 'expenses'], hi: ['खर्च', 'ख़र्च', 'लागत', 'kharch', 'kharcha'], ar: ['الإنفاق', 'إنفاق', 'أنفقنا', 'المصروفات', 'التكلفة', 'المصاريف'] },
  },
  {
    key: 'sqls',
    unit: 'count',
    money: false,
    currency: 'none',
    additive: true,
    parts: [{ view: 'leads', expr: 'count(*) FILTER (WHERE t.sql)' }],
    name: { en: 'Sales-ready leads (SQL)', ar: 'العملاء الجاهزون للمبيعات', hi: 'बिक्री के लिए तैयार लीड (SQL)' },
    meaning: { en: 'Leads created in the period that became sales-ready.', ar: 'العملاء المحتملون الذين أُنشئوا في الفترة وأصبحوا جاهزين للمبيعات.', hi: 'अवधि में बनी लीड जो बिक्री के लिए तैयार हुईं।' },
    formula: { en: 'Count of the period\'s leads with an SQL date or at the SQL stage', ar: 'عدد عملاء الفترة الذين لديهم تاريخ جاهزية أو في مرحلة الجاهزية', hi: 'अवधि की उन लीड की गिनती जिनकी SQL तारीख है या जो SQL चरण में हैं' },
    words: { en: ['sales-ready', 'sales ready', 'sales qualified', 'sqls', 'sql'], hi: ['बिक्री के लिए तैयार', 'एसक्यूएल', 'sql'], ar: ['الجاهزين للمبيعات', 'الجاهزون للمبيعات', 'جاهزين للمبيعات', 'جاهزون للمبيعات'] },
  },
  {
    key: 'mqls',
    unit: 'count',
    money: false,
    currency: 'none',
    additive: true,
    parts: [{ view: 'leads', expr: 'count(*) FILTER (WHERE t.mql)' }],
    name: { en: 'Marketing-qualified leads (MQL)', ar: 'العملاء المؤهلون تسويقيًا', hi: 'मार्केटिंग-योग्य लीड (MQL)' },
    meaning: { en: 'Leads created in the period that reached the marketing-qualified stage.', ar: 'العملاء المحتملون الذين أُنشئوا في الفترة ووصلوا إلى مرحلة التأهل التسويقي.', hi: 'अवधि में बनी लीड जो मार्केटिंग-योग्य चरण तक पहुँचीं।' },
    formula: { en: 'Count of the period\'s leads with an MQL date or at the MQL/SQL stage', ar: 'عدد عملاء الفترة الذين لديهم تاريخ تأهل أو في مرحلة التأهل أو الجاهزية', hi: 'अवधि की उन लीड की गिनती जिनकी MQL तारीख है या जो MQL/SQL चरण में हैं' },
    words: { en: ['marketing qualified', 'marketing-qualified', 'qualified leads', 'mqls', 'mql'], hi: ['मार्केटिंग-योग्य', 'योग्य लीड', 'एमक्यूएल', 'mql'], ar: ['المؤهلين تسويقيًا', 'المؤهلون تسويقيًا', 'مؤهلين تسويقيا', 'العملاء المؤهلين'] },
  },
  {
    key: 'won',
    unit: 'count',
    money: false,
    currency: 'none',
    additive: true,
    parts: [{ view: 'leads', expr: 'count(*) FILTER (WHERE t.won)' }],
    name: { en: 'Won deals', ar: 'الصفقات المكسوبة', hi: 'जीती गई डील' },
    meaning: { en: 'Leads created in the period that are won.', ar: 'العملاء المحتملون الذين أُنشئوا في الفترة وتم كسبهم.', hi: 'अवधि में बनी लीड जो जीती गईं।' },
    formula: { en: 'Count of the period\'s leads with the status Won', ar: 'عدد عملاء الفترة بحالة "مكسوبة"', hi: 'अवधि की उन लीड की गिनती जिनकी स्थिति "जीती" है' },
    words: { en: ['won deals', 'deals won', 'deals', 'won', 'wins', 'customers won'], hi: ['जीती गई डील', 'डील जीती', 'जीती', 'जीते', 'डील'], ar: ['الصفقات المكسوبة', 'صفقات مكسوبة', 'الصفقات الرابحة', 'الصفقات', 'صفقة'] },
  },
  {
    key: 'email_sent',
    unit: 'count',
    money: false,
    currency: 'none',
    additive: true,
    parts: [{ view: 'email_messages', expr: 'count(*)' }],
    name: { en: 'Emails sent', ar: 'رسائل البريد المرسلة', hi: 'भेजे गए ईमेल' },
    meaning: { en: 'Campaign emails handed to the email provider in the period.', ar: 'رسائل بريد الحملات التي سُلّمت لمزوّد البريد في الفترة.', hi: 'अवधि में ईमेल प्रदाता को सौंपे गए अभियान ईमेल।' },
    formula: { en: 'Count of sent emails', ar: 'عدد رسائل البريد المرسلة', hi: 'भेजे गए ईमेल की गिनती' },
    words: { en: ['emails sent', 'email sent', 'emails', 'email'], hi: ['ईमेल भेजे', 'भेजे गए ईमेल', 'ईमेल', 'email'], ar: ['رسائل البريد', 'البريد الإلكتروني', 'رسائل بريد', 'البريد'] },
  },
  {
    key: 'whatsapp_sent',
    unit: 'count',
    money: false,
    currency: 'none',
    additive: true,
    parts: [{ view: 'whatsapp_messages', expr: 'count(*)' }],
    name: { en: 'WhatsApp messages sent', ar: 'رسائل واتساب المرسلة', hi: 'भेजे गए व्हाट्सऐप संदेश' },
    meaning: { en: 'WhatsApp campaign messages sent, delivered or read in the period.', ar: 'رسائل حملات واتساب المرسلة أو المسلّمة أو المقروءة في الفترة.', hi: 'अवधि में भेजे, पहुँचे या पढ़े गए व्हाट्सऐप अभियान संदेश।' },
    formula: { en: 'Count of WhatsApp campaign messages sent', ar: 'عدد رسائل حملات واتساب المرسلة', hi: 'भेजे गए व्हाट्सऐप अभियान संदेशों की गिनती' },
    words: { en: ['whatsapp messages', 'whatsapp'], hi: ['व्हाट्सऐप', 'व्हाट्सएप', 'whatsapp'], ar: ['رسائل واتساب', 'واتساب', 'الواتساب'] },
  },
  {
    key: 'campaigns_active',
    unit: 'count',
    money: false,
    currency: 'none',
    additive: true,
    parts: [{ view: 'campaigns', expr: 'count(*)', where: "t.status NOT IN ('draft', 'archived')" }],
    name: { en: 'Active campaigns', ar: 'الحملات النشطة', hi: 'सक्रिय अभियान' },
    meaning: { en: 'Campaigns (not drafts or archived) whose dates overlap the period.', ar: 'الحملات (غير المسودات أو المؤرشفة) التي تتداخل تواريخها مع الفترة.', hi: 'अभियान (ड्राफ़्ट या संग्रहित नहीं) जिनकी तारीखें अवधि से मिलती हैं।' },
    formula: { en: 'Count of campaigns running in the period', ar: 'عدد الحملات الجارية في الفترة', hi: 'अवधि में चल रहे अभियानों की गिनती' },
    words: { en: ['active campaigns', 'running campaigns', 'live campaigns', 'campaigns running', 'how many campaigns', 'number of campaigns'], hi: ['सक्रिय अभियान', 'चल रहे अभियान', 'कितने अभियान', 'अभियानों की संख्या'], ar: ['الحملات النشطة', 'الحملات الجارية', 'كم حملة', 'عدد الحملات'] },
  },
  {
    key: 'leads',
    unit: 'count',
    money: false,
    currency: 'none',
    additive: true,
    parts: [{ view: 'leads', expr: 'count(*)' }],
    name: { en: 'Leads', ar: 'العملاء المحتملون', hi: 'लीड' },
    meaning: { en: 'Leads created in the period (every source: forms, WhatsApp, ads, imports, CRM).', ar: 'العملاء المحتملون الذين أُنشئوا في الفترة (من كل المصادر).', hi: 'अवधि में बनी लीड (हर स्रोत से: फ़ॉर्म, व्हाट्सऐप, विज्ञापन, आयात, CRM)।' },
    formula: { en: 'Count of leads created in the period', ar: 'عدد العملاء المحتملين الذين أُنشئوا في الفترة', hi: 'अवधि में बनी लीड की गिनती' },
    words: { en: ['leads', 'lead', 'enquiries', 'enquiry', 'inquiries', 'sign-ups', 'signups'], hi: ['लीड्स', 'लीड', 'पूछताछ', 'leads', 'lead'], ar: ['العملاء المحتملين', 'العملاء المحتملون', 'عملاء محتملين', 'عملاء محتملون', 'العملاء', 'عملاء'] },
  },
] as const satisfies readonly MetricDef[];

export type MetricKey = (typeof METRICS)[number]['key'];
export const METRIC_KEYS = METRICS.map((metric) => metric.key) as MetricKey[];
export const metricOf = (key: string): MetricDef | undefined => (METRICS as readonly MetricDef[]).find((metric) => metric.key === key);

/** The dimensions a metric can be split by: those every one of its views offers. */
export function dimensionsOf(metric: MetricDef): Dimension[] {
  const views = metric.parts.map((part) => VIEW_DEFS[part.view]);
  return DIMENSIONS.filter((dim) => views.every((view) => (TIME_DIMENSIONS.includes(dim) ? view.time.kind !== 'span' : Boolean(view.dims[dim]))));
}

/** The filters a metric can take: brand and campaign everywhere the view has them, source and channel on leads/spend. */
export function filtersOf(metric: MetricDef): (typeof FILTER_KEYS)[number][] {
  const dims = dimensionsOf(metric);
  return FILTER_KEYS.filter((key) => dims.includes(key));
}

export const DIMENSION_WORDS: Record<Dimension, Words> = {
  brand: { en: 'brand', ar: 'العلامة التجارية', hi: 'ब्रांड' },
  campaign: { en: 'campaign', ar: 'الحملة', hi: 'अभियान' },
  source: { en: 'source', ar: 'المصدر', hi: 'स्रोत' },
  channel: { en: 'channel', ar: 'القناة', hi: 'चैनल' },
  country: { en: 'country', ar: 'الدولة', hi: 'देश' },
  day: { en: 'day', ar: 'اليوم', hi: 'दिन' },
  week: { en: 'week', ar: 'الأسبوع', hi: 'हफ़्ता' },
  month: { en: 'month', ar: 'الشهر', hi: 'महीना' },
};

// ------------------------------------------------------------ periods

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const validDate = (text: unknown): text is string => typeof text === 'string' && DATE.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;
export const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
const shiftMonths = (date: string, months: number) => {
  const d = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
};
const weekStart = (date: string) => {
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  return shiftDate(date, -weekday);
};
export const MAX_PERIOD_DAYS = 731;

export type Range = { from: string; to: string; previous: { from: string; to: string } };

/** The dates a period covers on `today` (company time zone), and the comparable period before it. */
export function resolvePeriod(period: Period, today: string): Range {
  const same = (from: string, to: string): Range => {
    const days = daysBetween(from, to);
    return { from, to, previous: { from: shiftDate(from, -days), to: shiftDate(from, -1) } };
  };
  switch (period.code) {
    case 'today':
      return same(today, today);
    case 'yesterday':
      return same(shiftDate(today, -1), shiftDate(today, -1));
    case 'last_7_days':
      return same(shiftDate(today, -6), today);
    case 'last_30_days':
      return same(shiftDate(today, -29), today);
    case 'last_90_days':
      return same(shiftDate(today, -89), today);
    case 'last_n_days':
      return same(shiftDate(today, -(period.days - 1)), today);
    case 'this_week':
      return same(weekStart(today), today);
    case 'last_week': {
      const from = shiftDate(weekStart(today), -7);
      return same(from, shiftDate(from, 6));
    }
    case 'this_month': {
      // Month to date, against the same days of the month before.
      const from = monthStart(today);
      const previousFrom = shiftMonths(from, -1);
      const previousEnd = shiftDate(from, -1);
      const previousTo = shiftDate(previousFrom, daysBetween(from, today) - 1);
      return { from, to: today, previous: { from: previousFrom, to: previousTo < previousEnd ? previousTo : previousEnd } };
    }
    case 'last_month': {
      const from = shiftMonths(monthStart(today), -1);
      const to = shiftDate(monthStart(today), -1);
      return { from, to, previous: { from: shiftMonths(from, -1), to: shiftDate(from, -1) } };
    }
    case 'this_year': {
      const from = `${today.slice(0, 4)}-01-01`;
      const previousFrom = `${Number(today.slice(0, 4)) - 1}-01-01`;
      return { from, to: today, previous: { from: previousFrom, to: shiftDate(previousFrom, daysBetween(from, today) - 1) } };
    }
    case 'last_year': {
      const year = Number(today.slice(0, 4)) - 1;
      return { from: `${year}-01-01`, to: `${year}-12-31`, previous: { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` } };
    }
    case 'range':
      return same(period.from, period.to);
  }
}

// ------------------------------------------------------------ plan checks

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const FILTER_TEXT = /^[^\u0000-\u001f]{1,120}$/;

export type PlanProblem = 'metric_unknown' | 'period_invalid' | 'group_not_allowed' | 'filter_not_allowed' | 'plan_invalid';

/** Reads a plan from untrusted JSON (the model's answer, a dashboard widget). Throws the problem code. */
export function readPlan(value: unknown): Plan {
  const input = record(value);
  if (!input) throw new PlanError('plan_invalid');
  const metric = typeof input.metric === 'string' ? metricOf(input.metric) : undefined;
  if (!metric) throw new PlanError('metric_unknown');
  const periodInput = record(input.period) ?? (typeof input.period === 'string' ? { code: input.period } : null);
  let period: Period;
  const code = periodInput?.code;
  if (code === 'last_n_days') {
    const days = Number(periodInput!.days);
    if (!Number.isInteger(days) || days < 1 || days > 366) throw new PlanError('period_invalid');
    period = { code, days };
  } else if (code === 'range') {
    const from = periodInput!.from;
    const to = periodInput!.to;
    if (!validDate(from) || !validDate(to) || from > to || daysBetween(from, to) > MAX_PERIOD_DAYS) throw new PlanError('period_invalid');
    period = { code, from, to };
  } else if (typeof code === 'string' && (PERIOD_CODES as readonly string[]).includes(code)) {
    period = { code: code as Exclude<PeriodCode, 'last_n_days' | 'range'> };
  } else if (periodInput === null && input.period === undefined) {
    period = { code: 'last_30_days' };
  } else throw new PlanError('period_invalid');
  const groupBy = input.groupBy === undefined || input.groupBy === null || input.groupBy === '' ? null : input.groupBy;
  if (groupBy !== null && (typeof groupBy !== 'string' || !dimensionsOf(metric).includes(groupBy as Dimension))) throw new PlanError('group_not_allowed');
  const filtersInput = input.filters === undefined || input.filters === null ? {} : record(input.filters);
  if (!filtersInput) throw new PlanError('plan_invalid');
  const filters: Filters = {};
  for (const [key, raw] of Object.entries(filtersInput)) {
    if (raw === undefined || raw === null || raw === '') continue;
    if (!(FILTER_KEYS as readonly string[]).includes(key) || typeof raw !== 'string' || !FILTER_TEXT.test(raw.trim())) throw new PlanError('plan_invalid');
    if (!filtersOf(metric).includes(key as keyof Filters)) throw new PlanError('filter_not_allowed');
    filters[key as keyof Filters] = raw.trim();
  }
  const top = input.top === undefined || input.top === null ? null : Number(input.top);
  if (top !== null && (!Number.isInteger(top) || top < 1 || top > 50)) throw new PlanError('plan_invalid');
  return { metric: metric.key as MetricKey, period, groupBy: groupBy as Dimension | null, compare: input.compare === true, filters, top };
}

export class PlanError extends Error {
  constructor(readonly problem: PlanProblem) {
    super(problem);
  }
}

// ------------------------------------------------------------ the SQL

/** Where the query runs: the company facts and the reader's brands (never from the model). */
export type QueryScope = {
  today: string;
  timeZone: string;
  companyCurrency: string;
  /** The brands the reader may see (active brands; Agency: assigned only). */
  brandIds: string[];
  /** The reader sees every brand: rows with no brand (a campaign for every brand) count too. */
  everyBrand: boolean;
};

export type ComposedQuery = { sql: string; params: unknown[]; views: ViewName[]; metric: MetricDef; range: { from: string; to: string } };

export const MAX_GROUPS = 100;

/**
 * One SELECT for a plan and a date range. Every value is a parameter; every column and
 * expression is fixed text from this file. Rows: key, label, currency (or null), value (text).
 */
export function composeQuery(plan: Plan, scope: QueryScope, range: { from: string; to: string }): ComposedQuery {
  const metric = metricOf(plan.metric)!;
  const params: unknown[] = [];
  const named = new Map<string, string>();
  const bind = (name: string, value: unknown, cast: string) => {
    const known = named.get(name);
    if (known) return known;
    params.push(value);
    const placeholder = `$${params.length}::${cast}`;
    named.set(name, placeholder);
    return placeholder;
  };
  const dim = plan.groupBy;
  const time = dim !== null && TIME_DIMENSIONS.includes(dim);
  const views = new Set<ViewName>();

  const ctes = metric.parts.map((part, index) => {
    const view = VIEW_DEFS[part.view];
    views.add(part.view);
    const where: string[] = [];
    // The period.
    if (view.time.kind === 'instant') {
      const tz = bind('tz', scope.timeZone, 'text');
      where.push(`t.${view.time.column} >= (${bind('from', range.from, 'date')}::timestamp AT TIME ZONE ${tz})`, `t.${view.time.column} < ((${bind('to', range.to, 'date')} + 1)::timestamp AT TIME ZONE ${tz})`);
    } else if (view.time.kind === 'date') {
      where.push(`t.${view.time.column} BETWEEN ${bind('from', range.from, 'date')} AND ${bind('to', range.to, 'date')}`);
    } else {
      where.push(`(t.${view.time.column} IS NULL OR t.${view.time.column} <= ${bind('to', range.to, 'date')})`, `(t.${view.time.endColumn} IS NULL OR t.${view.time.endColumn} >= ${bind('from', range.from, 'date')})`);
    }
    // The reader's brands (always).
    where.push(`(t.brand_id = ANY(${bind('brands', scope.brandIds, 'uuid[]')}) OR (${bind('every', scope.everyBrand && !plan.filters.brand, 'boolean')} AND t.brand_id IS NULL))`);
    if (part.where) where.push(part.where.includes('{currency}') ? part.where.replace('{currency}', bind('currency', scope.companyCurrency, 'text')) : part.where);
    // Filters.
    if (plan.filters.brand) where.push(`t.brand_id IN (SELECT b.id FROM insights.brands b WHERE lower(b.name) = lower(${bind('f_brand', plan.filters.brand, 'text')}))`);
    if (plan.filters.campaign) where.push(`t.campaign_id IN (SELECT c.id FROM insights.campaigns c WHERE lower(c.name) = lower(${bind('f_campaign', plan.filters.campaign, 'text')}))`);
    if (plan.filters.source) where.push(`t.source = ${bind('f_source', plan.filters.source, 'text')}`);
    if (plan.filters.channel) where.push(`t.channel = ${bind('f_channel', plan.filters.channel, 'text')}`);
    // The key.
    let key = `'total'`;
    if (dim !== null && time) {
      const format = dim === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD';
      const column = view.time.kind === 'instant' ? `(t.${view.time.column} AT TIME ZONE ${bind('tz', scope.timeZone, 'text')})` : `t.${view.time.column}::timestamp`;
      key = `to_char(date_trunc('${dim}', ${column}), '${format}')`;
    } else if (dim !== null) key = `coalesce(${view.dims[dim]!}, '')`;
    const currency = metric.currency === 'row' && view.currency ? view.currency : 'NULL::text';
    const alias = index === 0 ? 'a' : 'b';
    return `${alias} AS (SELECT ${key} AS key, ${currency} AS currency, ${part.expr} AS v FROM insights.${part.view} t WHERE ${where.join(' AND ')} GROUP BY 1, 2)`;
  });

  const value = metric.combine ? `round(a.v / nullif(b.v, 0), ${metric.combine.decimals})` : 'a.v';
  const body = metric.parts.length === 2 ? `SELECT coalesce(a.key, b.key) AS key, NULL::text AS currency, ${value} AS v FROM a FULL JOIN b ON a.key = b.key` : `SELECT a.key, a.currency, a.v FROM a`;
  let label = 'r.key';
  let join = '';
  if (dim === 'brand') {
    views.add('brands');
    join = ' LEFT JOIN insights.brands n ON n.id::text = r.key';
    label = 'coalesce(n.name, r.key)';
  } else if (dim === 'campaign') {
    views.add('campaigns');
    join = ' LEFT JOIN insights.campaigns n ON n.id::text = r.key';
    label = 'coalesce(n.name, r.key)';
  }
  const order = time ? 'r.key' : 'r.v DESC NULLS LAST, r.key';
  const limit = dim === null ? '' : ` LIMIT ${Math.min(plan.top ?? MAX_GROUPS, MAX_GROUPS) + 1}`;
  const sql = `WITH ${ctes.join(', ')} SELECT r.key, ${label} AS label, r.currency, r.v::text AS value FROM (${body}) r${join} ORDER BY ${order}${limit}`;
  return { sql, params, views: [...views], metric, range };
}
