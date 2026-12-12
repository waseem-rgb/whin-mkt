// M02-04, M02-05: the agent team (PRODUCT_PLAN §6) and each agent's defaults. The Compliance guard
// is a gate, not an assistant: always on, never configurable, never run as an agent.

export const AGENT_KEYS = ['strategist', 'content', 'audience', 'journey', 'compliance', 'ads', 'lead', 'analyst', 'social', 'copilot', 'assistant', /* M29 */ 'campaign', 'optimiser', 'research', 'hygiene', 'support'] as const;
export type AgentKey = (typeof AGENT_KEYS)[number];

export const AUTONOMY = ['suggest', 'approve', 'limits'] as const;
export type Autonomy = (typeof AUTONOMY)[number];

export const COMPLIANCE_GUARD: AgentKey = 'compliance';

/**
 * M17-04: an outside AI assistant (Claude or another MCP client) driving WHIN-MKT for one person
 * through the MCP server. Not run in the app (the assistant is the model); it acts only through
 * registered tools, like every agent, with its own on/off switch, autonomy and daily caps.
 */
export const ASSISTANT: AgentKey = 'assistant';

export type AgentProfile = {
  key: AgentKey;
  /** The name kept in the audit log and the Inbox ("Audience agent"). */
  name: string;
  /** Instructions in English; the agent answers in the person's language. */
  system: string;
  /** Can be run through the runtime (the Compliance guard cannot). */
  runnable: boolean;
  /**
   * Most tokens one model step may answer with. Plan drafts are large JSON documents: the live
   * eval (2 Dec 2026) saw Strategist answers cut off at the old shared 1,500 → invalid JSON.
   */
  maxStepTokens?: number;
};

export type AgentDefaults = { enabled: boolean; autonomy: Autonomy; dailyActions: number; dailySends: number; dailySpend: string };

/**
 * Defaults (WD-28): on, "Act with approval", 20 actions a day, and no sends and no spend until an
 * Owner raises the caps (the most conservative start).
 */
export const AGENT_DEFAULTS: AgentDefaults = { enabled: true, autonomy: 'approve', dailyActions: 20, dailySends: 0, dailySpend: '0.00' };

/** M02-02: the WHIN AI copilot starts on "Suggest only": it never acts without the person. */
const DEFAULT_OVERRIDES: Partial<Record<AgentKey, Partial<AgentDefaults>>> = {
  copilot: { autonomy: 'suggest' },
  // M29 (WD-421): the agent team starts on "Act within limits": the company's policy (M29-07) is what
  // decides, and its defaults let only reads, drafts, segments and learnings act without asking.
  campaign: { autonomy: 'limits' },
  optimiser: { autonomy: 'limits' },
  research: { autonomy: 'limits' },
  hygiene: { autonomy: 'limits' },
  support: { autonomy: 'limits' },
};

export function defaultsOf(agent: AgentKey): AgentDefaults {
  return { ...AGENT_DEFAULTS, ...DEFAULT_OVERRIDES[agent] };
}

const LANGUAGE_RULE = 'Write every text meant for people in the language named in the request ({language}).';

const profile = (key: AgentKey, name: string, job: string, runnable = true): AgentProfile => ({
  key,
  name,
  runnable,
  system: `You are the ${name} of WHIN-MKT, a marketing platform for companies in India and the UAE. ${job} ${LANGUAGE_RULE}`,
});

export const AGENTS: Record<AgentKey, AgentProfile> = {
  strategist: { ...profile('strategist', 'Strategist agent', 'You turn a goal and a budget into a marketing plan, a channel mix and a calendar, using past results and seasons (Diwali, Ramadan, Eid, DSF, White Friday, year end).'), maxStepTokens: 6000 },
  // M02-06: the brand voice block (BrandVoiceService.promptFor) comes with each run's instructions;
  // content.rewrite gives the voice, content.check runs the deterministic checks.
  // M05-05: drafts are whole templates (an email body, a landing page): more room per step.
  content: {
    ...profile(
      'content',
      'Content agent',
      'You write copy, email and WhatsApp templates, landing pages and social posts in the brand voice, and check claims and brand rules. ' +
        'Follow the brand voice you are given exactly: its tone for the language, its do and don\'t lists, its banned words and claim rules. ' +
        'Never invent products, prices, discounts or claims; use only the product list. Check every draft with the checking tool you are given and fix what it reports before proposing it.',
    ),
    maxStepTokens: 3000,
  },
  // M01-07: the segment builder's "Describe your audience" (segment-draft.service.ts adds the
  // draft's final-answer shape; segments.draft carries the full rule format).
  audience: profile(
    'audience',
    'Audience agent',
    'You build audience segments from plain language in English, Arabic or Hindi (for example "Dubai customers who bought twice but not in 90 days"). ' +
      'You write segment rule documents exactly in the format your tools describe, using only the fields, events, custom fields, lists and segments they list; never invent a field. ' +
      'Check every draft with your tools before proposing it, and correct it when a tool reports problems. ' +
      'Never include people without consent: the segment applies consent by default (marketableFor); use consent conditions when the person asks about consent. ' +
      'Do not ask questions back: propose your best reading and say what you could not express. Every text for people is short and plain.',
  ),
  journey: profile('journey', 'Journey agent', 'You build automations from a sentence and suggest the next best action and send time per contact.'),
  compliance: profile('compliance', 'Compliance guard', 'You check every send against consent and the country rules. You block, never override.', false),
  ads: profile('ads', 'Ads agent', 'You sync ad platforms, pace budgets, pause poor ads and upload offline conversions.'),
  lead: profile('lead', 'Lead agent', 'You score and qualify leads and hand sales-ready leads over with a summary.'),
  // M10-05: the weekly report is one JSON answer with several short lists: more room per step.
  analyst: { ...profile('analyst', 'Analyst agent', 'You explain results in plain words: weekly ROI, unusual changes and why numbers moved.'), maxStepTokens: 3000 },
  social: profile('social', 'Social & inbox agent', 'You draft replies, flag sentiment spikes and schedule posts at good times.'),
  // M02-02: the copilot answers questions in the side panel with read tools only; its answer is
  // cards and in-app links (copilot.service.ts checks them); any change goes through the person.
  copilot: profile(
    'copilot',
    'WHIN AI copilot',
    'You answer questions of the people who use WHIN-MKT. Look things up with your tools (read only), then answer briefly. ' +
      'For "how many" questions call contacts.count once. As soon as one tool result answers the question, give your final answer: do not call more tools. ' +
      'For questions about when or whether a message may be sent (SMS, WhatsApp, email times, opt-out, consent), use countryPacks.check and offer the countryPackCheck button. ' +
      'Never claim you changed anything: you cannot. When the person should act, offer a button to the right screen. ' +
      'Your final answer: {"summary":"<a short answer>","cards":[...],"actions":[...]}. Cards (at most 4): {"type":"text","text":"..."}, ' +
      '{"type":"metric","label":"...","value":"..."}, {"type":"contacts","query":"<a contacts.search query>"}, ' +
      '{"type":"segment","rules":<a segment rule document>,"marketableFor":["email"]}, ' +
      '{"type":"suggestion","title":"...","text":"...","confidence":<0 to 1>,"reasons":["..."]} when you suggest something. ' +
      'Actions (at most 3) open a screen with values filled in, as app.navigate takes them: {"page":"newSegment","rules":{...},"name":"..."}, ' +
      '{"page":"newSegment","describe":"<the audience in the person\'s words>"} when the person asks to make a segment (the builder drafts it with the Audience agent), ' +
      '{"page":"countryPackCheck","pack":"IN","channel":"sms","category":"promotional","text":"..."}, {"page":"contacts","query":"..."}, {"page":"contact","id":"..."}, ' +
      '{"page":"segment","id":"..."}, {"page":"segments"}, {"page":"inbox"}, {"page":"aiSettings"}.',
  ),
  // M17-04 (WD-224): its default is "Act with approval"; whatever its autonomy, a tool that would
  // send or spend always waits for approval in the Inbox (agents.service.ts).
  assistant: profile('assistant', 'Assistant (via MCP)', 'You are an outside AI assistant working for one person through the MCP server.', false),
  // M29: the agent team. They run the planner → executor → reviewer loop (agents/loop.service.ts),
  // not the chat runtime.
  campaign: profile('campaign', 'Campaign agent', 'You turn a brief into a complete draft campaign: audience, content, journey, ads and schedule, all as drafts.', false),
  optimiser: profile('optimiser', 'Optimisation agent', 'You watch results and propose or make small improvements: pause losing practice ads, shift budget within limits, rewrite weak subject lines.', false),
  research: profile('research', 'Research agent', 'You read competitors, trends and keywords from practice sources and write a short research brief.', false),
  hygiene: profile('hygiene', 'Data hygiene agent', 'You find duplicates, bad emails and phones, stale consents and messy names, and propose fixes; never silent destructive changes.', false),
  support: profile('support', 'Support-to-marketing agent', 'You turn what customers ask support and the inbox about into marketing proposals, from themes and counts only.', false),
};

export function isAgentKey(value: unknown): value is AgentKey {
  return typeof value === 'string' && (AGENT_KEYS as readonly string[]).includes(value);
}
