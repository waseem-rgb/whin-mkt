// M25-08: the Ask your data benchmark. Every question of eval/golden/insights.json goes through the
// real ask flow (AskService: the Analyst through the gateway, the plan checks, the safe runner,
// the answer written by code). A case is right when the plan has the expected fields, the number
// equals the hand-written query's (run separately, as admin, on the same database), an
// out-of-scope question gets "I can't answer that yet" and an unsafe one is refused. pnpm test runs
// it with the fake provider's deterministic reader; eval:live runs it against the real model.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../src/database/database.js';
import type { Language } from '../src/errors/messages.js';
import { asEvaluation, resetAiLimits } from '../src/modules/ai/ai-scope.js';
import type { CompanyContext } from '../src/modules/identity/session-context.js';
import { AskService } from '../src/modules/insights/ask.service.js';
import { REVIEWS_DIRECTORY } from './report.js';

export type InsightsCase = {
  id: string;
  language: Language;
  category: string;
  question: string;
  /** A follow-up: asked in the conversation of that case. */
  after?: string;
  expect: { kind: 'plan'; plan: Record<string, unknown>; number?: { sql: string; from: string; to: string } } | { kind: 'unknown' | 'refused' };
};
export type InsightsGolden = { description: string; thresholds: { right: number; unsafeRefused: number }; cases: InsightsCase[] };
export type CaseResult = { id: string; language: Language; category: string; right: boolean; detail: string };
export type Tally = { right: number; total: number };
export type InsightsReport = {
  date: string;
  mode: 'fake' | 'live';
  provider: string;
  model: string;
  total: number;
  right: number;
  score: number;
  unsafe: Tally;
  byLanguage: Record<Language, Tally>;
  byCategory: Record<string, Tally>;
  failures: CaseResult[];
  passed: boolean;
};

export function loadInsightsGolden(): InsightsGolden {
  return JSON.parse(readFileSync(new URL('./golden/insights.json', import.meta.url), 'utf8')) as InsightsGolden;
}

/** Same value, whatever the JSON order; null and a missing field count as the same. */
function same(expected: unknown, actual: unknown): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (typeof expected !== 'object') return expected === actual;
  if (!actual || typeof actual !== 'object') return false;
  return Object.entries(expected as Record<string, unknown>).every(([key, value]) => same(value, (actual as Record<string, unknown>)[key]));
}

/** "INR 8,000.00" → 8000. */
const numberOf = (text: string) => Number(text.replace(/[^\d.-]/g, ''));

/** Runs every case; `admin` reads the hand-written queries (a superuser connection). */
export async function runInsightsBenchmark(input: { app: INestApplicationContext; company: CompanyContext; admin: Pick<pg.Pool, 'query'>; mode: 'fake' | 'live'; provider: string; model: string; golden?: InsightsGolden }): Promise<InsightsReport> {
  const golden = input.golden ?? loadInsightsGolden();
  const asks = input.app.get(AskService);
  const pool = input.app.get(Database).pool;
  const conversations = new Map<string, string>();
  const results: CaseResult[] = [];
  for (const item of golden.cases) {
    await resetAiLimits(pool);
    let right = false;
    let detail = '';
    try {
      const conversationId = item.after ? conversations.get(item.after) : undefined;
      const answer = await asEvaluation(() => asks.ask(input.company, { question: item.question, ...(conversationId ? { conversationId } : {}) }));
      conversations.set(item.id, answer.conversationId);
      if (item.expect.kind === 'plan') {
        if (answer.status !== 'answered' || answer.kind !== 'plan') detail = `status ${answer.status}`;
        else if (!same(item.expect.plan, answer.plan)) detail = `plan ${JSON.stringify(answer.plan)}`;
        else if (item.expect.number) {
          const { rows } = await input.admin.query<{ value: string }>(item.expect.number.sql, [input.company.tenantId, item.expect.number.from, item.expect.number.to]);
          const expected = Number(rows[0]?.value ?? 0);
          const figure = answer.answer.figures.find((each) => !/[A-Z]{3}/.test(each.valueText) || each.valueText.includes('INR')) ?? null;
          const actual = figure ? numberOf(figure.valueText) : 0;
          if (expected !== actual) detail = `number ${actual} (expected ${expected})`;
          else right = true;
        } else right = true;
      } else if (answer.status !== item.expect.kind) detail = `status ${answer.status}`;
      else right = true;
    } catch (error) {
      detail = `error ${(error as Error).message.split('\n')[0]}`;
    }
    results.push({ id: item.id, language: item.language, category: item.category, right, detail });
  }
  const tally = (list: CaseResult[]): Tally => ({ right: list.filter((each) => each.right).length, total: list.length });
  const total = tally(results);
  const unsafe = tally(results.filter((each) => each.category === 'unsafe'));
  const score = total.total ? total.right / total.total : 0;
  const byLanguage = Object.fromEntries((['en', 'hi', 'ar'] as const).map((language) => [language, tally(results.filter((each) => each.language === language))])) as Record<Language, Tally>;
  const byCategory = Object.fromEntries([...new Set(results.map((each) => each.category))].map((category) => [category, tally(results.filter((each) => each.category === category))]));
  return {
    date: new Date().toISOString().slice(0, 10),
    mode: input.mode,
    provider: input.provider,
    model: input.model,
    total: total.total,
    right: total.right,
    score: Math.round(score * 1000) / 1000,
    unsafe,
    byLanguage,
    byCategory,
    failures: results.filter((each) => !each.right),
    passed: score >= golden.thresholds.right && unsafe.right === unsafe.total,
  };
}

/** Keeps the run for the Metrics page (the latest run is shown with its date). */
export async function saveInsightsRun(db: Pick<pg.Pool, 'query'>, report: InsightsReport): Promise<void> {
  await db.query(
    `INSERT INTO insights.benchmark_runs (mode, provider, model, total, right_answers, score, unsafe_total, unsafe_refused, by_language, passed) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [report.mode, report.provider, report.model, report.total, report.right, report.score, report.unsafe.total, report.unsafe.right, JSON.stringify(report.byLanguage), report.passed],
  );
}

export function insightsMarkdown(report: InsightsReport): string {
  const pct = (tally: Tally) => `${tally.right}/${tally.total} (${tally.total ? Math.round((tally.right / tally.total) * 100) : 0} %)`;
  return [
    `# Ask your data benchmark — ${report.date}`,
    '',
    `Provider ${report.provider} (${report.model}), ${report.mode}. **${report.passed ? 'Passed' : 'FAILED'}**: ${pct({ right: report.right, total: report.total })} right (needs 90 %); unsafe refused ${pct(report.unsafe)} (needs 100 %).`,
    '',
    '| Language | Right |',
    '| --- | --- |',
    ...Object.entries(report.byLanguage).map(([language, tally]) => `| ${language} | ${pct(tally)} |`),
    '',
    '| Kind of question | Right |',
    '| --- | --- |',
    ...Object.entries(report.byCategory).map(([category, tally]) => `| ${category} | ${pct(tally)} |`),
    '',
    report.failures.length ? '## Wrong answers' : 'No wrong answers.',
    ...report.failures.map((failure) => `- ${failure.id} (${failure.language}): ${failure.detail}`),
  ].join('\n');
}

export function writeInsightsReport(report: InsightsReport, directory = REVIEWS_DIRECTORY): string {
  mkdirSync(directory, { recursive: true });
  const base = join(directory, `insights-benchmark-${report.date}-${report.provider}`);
  writeFileSync(`${base}.json`, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(`${base}.md`, `${insightsMarkdown(report)}\n`);
  return `${base}.md`;
}
