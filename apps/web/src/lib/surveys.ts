// M16-01, M16-02, M16-03: surveys as the API sends them, and small display helpers.
import type { Tone } from "@whinora/whin-ui";

export type Lang = "en" | "ar" | "hi";
export type Texts = Partial<Record<Lang, string>>;
export const LANGS: readonly Lang[] = ["en", "ar", "hi"];
export const QUESTION_TYPES = [
  "nps",
  "csat",
  "rating",
  "single",
  "multi",
  "text",
  "yesno",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export type Question = {
  key: string;
  type: QuestionType;
  label: Texts;
  options?: { key: string; label: Texts }[];
  required: boolean;
  showIf?: { question: string; in: string[] };
};
export type Category = "promoter" | "passive" | "detractor";
export type Counts = { promoter: number; passive: number; detractor: number };

export type SurveyStats = {
  responses: number;
  categories: Counts;
  nps: number | null;
  csat: string | null;
  invites: { sent: number; throttled: number; blocked: number };
  responseRate: number | null;
};
export type SurveyRow = SurveyStats & {
  id: string;
  name: string;
  kind: "nps" | "csat" | "custom";
  brand: { id: string; name: string };
  status: SurveyStatus;
  trigger: Trigger;
  channels: ("email" | "whatsapp")[];
  anonymous: boolean;
};
export type SurveyStatus = "draft" | "active" | "closed" | "archived";
export type Trigger = "manual" | "after_delivery" | "quarterly";

export type SurveysOverview = {
  items: SurveyRow[];
  kpis: {
    nps: number | null;
    responses: number;
    promoters: number;
    detractors: number;
    tasks: number;
  };
  brands: { id: string; name: string; defaultLanguage: string }[];
  can: {
    edit: boolean;
    send: boolean;
    seeContacts: boolean;
    export: boolean;
    segments: boolean;
    ai: boolean;
  };
};

export type Survey = {
  id: string;
  brand: { id: string; name: string };
  kind: "nps" | "csat" | "custom";
  name: string;
  title: Texts;
  intro: Texts;
  thanks: Texts;
  questions: Question[];
  languages: Lang[];
  status: SurveyStatus;
  anonymous: boolean;
  linkEnabled: boolean;
  channels: ("email" | "whatsapp")[];
  whatsappTemplate: string | null;
  trigger: Trigger;
  delayDays: number;
  segmentId: string | null;
  throttleDays: number;
  detractorTask: boolean;
  taskDueDays: number;
  promoterReferral: boolean;
  lastQuarter: string | null;
  links: { hosted: string; iframe: string };
  updatedAt: string;
};

export type Themes = {
  summary: string;
  themes: {
    label: string;
    count: number;
    sentiment: "positive" | "mixed" | "negative";
  }[];
  confidence: number;
  comments: number;
  at: string;
};
export type SurveyDetail = {
  survey: Survey;
  stats: SurveyStats;
  whatsappTemplates: { name: string; language: string }[];
  segments: { id: string; name: string }[];
  themes: Partial<Record<Lang, Themes>>;
};
export type ResponseRow = {
  id: string;
  contact: { id: string; name: string } | null;
  anonymous: boolean;
  via: "email" | "whatsapp" | "link" | "embed";
  language: Lang;
  score: number | null;
  category: Category | null;
  answers: Record<string, string | number | string[]>;
  comment: string | null;
  task: { system: "built_in" | "crm" } | null;
  followUp: string | null;
  referral: string | null;
  submittedAt: string;
};
export type RunCounts = {
  sent: number;
  blocked: number;
  failed: number;
  throttled: number;
  already: number;
};
export type ContactSurveys = {
  latest: {
    score: number | null;
    category: Category | null;
    kind: string;
    survey: string;
    at: string;
  } | null;
  items: {
    id: string;
    survey: { id: string; name: string };
    kind: string;
    score: number | null;
    category: Category | null;
    via: string;
    at: string;
  }[];
};

export type PublicQuestion = {
  key: string;
  type: QuestionType;
  label: string;
  required: boolean;
  options?: { key: string; label: string }[];
  showIf?: { question: string; in: string[] };
};
export type PublicSurvey = {
  language: Lang;
  languages: Lang[];
  brand: string;
  state: "open" | "answered" | "expired";
  anonymous: boolean;
  title: string;
  intro: string;
  thanks: string;
  questions: PublicQuestion[];
};

export const CATEGORY_TONE: Record<Category, Tone> = {
  promoter: "success",
  passive: "neutral",
  detractor: "error",
};
export const STATUS_TONE: Record<SurveyStatus, Tone> = {
  draft: "neutral",
  active: "success",
  closed: "info",
  archived: "neutral",
};

export function textIn(
  texts: Texts | null | undefined,
  language: string,
): string {
  if (!texts) return "";
  return (
    texts[language as Lang] ||
    texts.en ||
    Object.values(texts).find(Boolean) ||
    ""
  );
}

/** NPS 9–10 promoter, 7–8 passive, 0–6 detractor; CSAT 4–5, 3, 1–2 (as the API, WD-215). */
export function categoryOf(type: "nps" | "csat", score: number): Category {
  if (type === "nps")
    return score >= 9 ? "promoter" : score >= 7 ? "passive" : "detractor";
  return score >= 4 ? "promoter" : score === 3 ? "passive" : "detractor";
}

/** Whether a question is shown for the answers so far (the API decides the same way). */
export function isShown(
  questions: {
    key: string;
    type: QuestionType;
    showIf?: { question: string; in: string[] };
  }[],
  key: string,
  answers: Record<string, unknown>,
): boolean {
  const question = questions.find((one) => one.key === key);
  if (!question?.showIf) return !!question;
  const parent = questions.find((one) => one.key === question.showIf!.question);
  if (!parent || !isShown(questions, parent.key, answers)) return false;
  const value = answers[parent.key];
  if (value === undefined || value === "") return false;
  const values = Array.isArray(value) ? value.map(String) : [String(value)];
  if (
    (parent.type === "nps" || parent.type === "csat") &&
    typeof value === "number"
  )
    values.push(categoryOf(parent.type, value));
  return values.some((one) => question.showIf!.in.includes(one));
}

/** The values a question's answer can take for "Show only if". */
export function showIfValues(question: Question): string[] {
  switch (question.type) {
    case "nps":
      return [
        "promoter",
        "passive",
        "detractor",
        ...Array.from({ length: 11 }, (_, n) => String(n)),
      ];
    case "csat":
      return ["promoter", "passive", "detractor", "1", "2", "3", "4", "5"];
    case "rating":
      return ["1", "2", "3", "4", "5"];
    case "yesno":
      return ["yes", "no"];
    case "single":
    case "multi":
      return (question.options ?? []).map((option) => option.key);
    default:
      return [];
  }
}
