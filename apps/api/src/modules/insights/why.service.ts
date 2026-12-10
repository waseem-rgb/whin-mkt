// M25-09: "Why did this happen?". A plan's period is compared with the one before; the change is
// split by brand, campaign, source and channel (whichever the metric has), each group's share of
// it worked out from the database's rows with the reader's own rights, and the biggest
// contributors ranked. For a count or an amount a group's contribution is its own change; for a
// rate it is the change of the rate in that group. The Analyst only explains the ranked drivers
// in the person's language (with the AI chip); a sentence with a number the drivers do not hold
// is replaced by one written by code (WD-244).
import { Inject, Injectable } from '@nestjs/common';
import { ApiError } from '../../errors/api-error.js';
import { AgentsService } from '../ai/agents.service.js';
import { AiGateway } from '../ai/ai-gateway.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import type { CompanyContext } from '../identity/session-context.js';
import { changeOf, NONE_WORD, showValue, units } from './answer.js';
import { numbersAreKnown } from './briefing-text.js';
import { checkedPlan, InsightsService, mayAsk } from './insights.service.js';
import { type Dimension, dimensionsOf, DIMENSION_WORDS, type Lang, type MetricDef, metricOf, type Plan } from './semantic-layer.js';
import { whyFallback } from './why-text.js';

export const WHY_DIMENSIONS: Dimension[] = ['brand', 'campaign', 'source', 'channel'];
const TOP = 5;

export type Driver = { dimension: Dimension; dimensionName: string; key: string; label: string; nowText: string; beforeText: string; contributionText: string; direction: 'up' | 'down' | 'flat'; share: string | null };
export type WhyResult = {
  metric: string;
  metricName: string;
  range: { from: string; to: string };
  previousRange: { from: string; to: string };
  total: { nowText: string; beforeText: string; change: string | null; direction: 'up' | 'down' | 'flat' | null; currency: string | null };
  drivers: Driver[];
  byDimension: { dimension: Dimension; dimensionName: string; rows: Driver[] }[];
  summary: string;
  ai: boolean;
  confidence: string | null;
  reasons: string[];
};

const abs = (value: bigint) => (value < 0n ? -value : value);
/** A decimal string from units (4 decimals) with the metric's decimals. */
function fromUnits(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const scale = 10n ** BigInt(4 - decimals);
  const rounded = (abs(value) + scale / 2n) / scale;
  const base = 10n ** BigInt(decimals);
  const whole = rounded / base;
  return `${negative && rounded !== 0n ? '-' : ''}${whole}${decimals ? `.${(rounded % base).toString().padStart(decimals, '0')}` : ''}`;
}

@Injectable()
export class WhyService {
  constructor(
    @Inject(InsightsService) private readonly insights: InsightsService,
    @Inject(AiGateway) private readonly gateway: AiGateway,
    @Inject(AgentsService) private readonly agents: AgentsService,
  ) {}

  /** POST /v1/insights/why { plan }: the drivers of the change, with the reader's rights. */
  async why(company: CompanyContext, body: unknown, language: Lang): Promise<WhyResult> {
    if (!mayAsk(company)) throw ApiError.forbidden();
    const input = objectWithOnly(body ?? {}, ['plan']);
    const asked = checkedPlan(input.plan);
    const metric = metricOf(asked.metric)!;
    const base: Plan = { ...asked, groupBy: null, compare: true, top: null };
    const total = await this.insights.runPlan(company, base);
    // One currency: the company's when the metric has one per row.
    const currency = metric.currency === 'row' ? (total.rows.find((row) => row.currency === total.companyCurrency)?.currency ?? total.rows[0]?.currency ?? total.companyCurrency) : metric.currency === 'company' ? total.companyCurrency : null;
    const pick = <T extends { currency: string | null }>(rows: T[]) => rows.filter((row) => metric.currency !== 'row' || row.currency === currency);
    const decimals = metric.unit === 'count' ? 0 : metric.unit === 'percent' ? 1 : 2;
    const show = (value: string | null) => showValue(value === null ? null : metric.unit === 'count' ? fromUnits(units(value), 0) : value, metric, currency);
    const nowValue = pick(total.rows)[0]?.value ?? '0';
    const beforeValue = pick(total.previous ?? [])[0]?.value ?? '0';
    const totalChange = changeOf(nowValue, beforeValue, metric);

    const byDimension: WhyResult['byDimension'] = [];
    const all: (Driver & { weight: bigint })[] = [];
    for (const dimension of WHY_DIMENSIONS.filter((dim) => dimensionsOf(metric).includes(dim) && !(asked.filters as Record<string, unknown>)[dim])) {
      const split = await this.insights.runPlan(company, { ...base, groupBy: dimension });
      const now = pick(split.rows);
      const before = pick(split.previous ?? []);
      const keys = [...new Set([...now.map((row) => row.key), ...before.map((row) => row.key)])];
      const label = (key: string) => now.find((row) => row.key === key)?.label ?? before.find((row) => row.key === key)?.label ?? key;
      const totalDiff = units(nowValue) - units(beforeValue);
      const rows = keys.map((key) => {
        const a = now.find((row) => row.key === key)?.value ?? '0';
        const b = before.find((row) => row.key === key)?.value ?? '0';
        const diff = units(a) - units(b);
        const share = metric.additive && totalDiff !== 0n ? `${fromUnits((diff * 1_000_000n) / totalDiff, 1)}%` : null;
        return {
          dimension,
          dimensionName: DIMENSION_WORDS[dimension][language],
          key,
          label: key === '' ? NONE_WORD(language) : label(key),
          nowText: show(a),
          beforeText: show(b),
          contributionText: `${diff > 0n ? '+' : ''}${show(fromUnits(diff, decimals))}`,
          direction: diff > 0n ? ('up' as const) : diff < 0n ? ('down' as const) : ('flat' as const),
          share,
          weight: abs(diff),
        };
      });
      rows.sort((x, y) => (y.weight > x.weight ? 1 : y.weight < x.weight ? -1 : 0));
      all.push(...rows.filter((row) => row.weight > 0n));
      byDimension.push({ dimension, dimensionName: DIMENSION_WORDS[dimension][language], rows: rows.slice(0, 10).map(({ weight: _weight, ...row }) => row) });
    }
    all.sort((x, y) => (y.weight > x.weight ? 1 : y.weight < x.weight ? -1 : 0));
    const drivers = all.slice(0, TOP).map(({ weight: _weight, ...row }) => row);
    const result: Omit<WhyResult, 'summary' | 'ai' | 'confidence' | 'reasons'> = {
      metric: metric.key,
      metricName: metric.name[language],
      range: total.range,
      previousRange: total.previousRange,
      total: { nowText: show(nowValue), beforeText: show(beforeValue), change: totalChange.change, direction: totalChange.direction, currency },
      drivers,
      byDimension,
    };
    return { ...result, ...(await this.narrate(company, result, language, metric)) };
  }

  /** The Analyst's words about the drivers (or the code's, when they state an unknown number). */
  private async narrate(company: CompanyContext, result: Omit<WhyResult, 'summary' | 'ai' | 'confidence' | 'reasons'>, language: Lang, metric: MetricDef) {
    const fallback = whyFallback(result, language);
    const facts = { figures: [{ label: result.metricName, valueText: result.total.nowText, previousText: result.total.beforeText, change: result.total.change }, ...result.drivers.map((driver) => ({ label: driver.label, valueText: driver.nowText, previousText: driver.beforeText, change: `${driver.contributionText} ${driver.share ?? ''}` }))], anomalies: [], approvals: [] };
    try {
      await this.agents.ensureFeature(company, 'analyst', 'insights.why');
      const reply = await this.gateway.complete({
        tenantId: company.tenantId,
        agent: 'analyst',
        purpose: 'insights.why',
        system: `You explain why a marketing figure changed, in ${language === 'ar' ? 'Arabic' : language === 'hi' ? 'Hindi' : 'English'}, in two or three short sentences, naming the biggest contributors given. Use only numbers that appear in the data. Answer with JSON {"summary": "...", "confidence": 0-1, "reasons": ["..."]}.`,
        messages: [{ role: 'user', content: `Why did ${metric.name.en} change?` }],
        data: [{ label: 'change_and_drivers', text: JSON.stringify({ metric: result.metricName, now: result.total.nowText, before: result.total.beforeText, change: result.total.change, drivers: result.drivers.map((driver) => ({ by: driver.dimensionName, name: driver.label, now: driver.nowText, before: driver.beforeText, contribution: driver.contributionText, share: driver.share })) }) }],
        json: true,
        validate: (value: unknown) => typeof (value as { summary?: unknown } | null)?.summary === 'string' && ((value as { summary: string }).summary.trim().length > 0),
        maxTokens: 400,
        meta: { result, language },
      });
      const answer = reply.json as { summary: string; confidence?: number; reasons?: unknown };
      const text = answer.summary.trim().slice(0, 1200);
      // Names (a campaign called "Diwali 2026") are not figures: they are taken out before the check.
      const names = [result.metricName, ...result.drivers.map((driver) => driver.label)].sort((a, b) => b.length - a.length);
      const checked = names.reduce((rest, name) => rest.split(name).join(' '), text);
      if (!numbersAreKnown(checked, facts as never)) return { summary: fallback, ai: false, confidence: null, reasons: [] };
      return {
        summary: text,
        ai: true,
        confidence: typeof answer.confidence === 'number' && answer.confidence >= 0 && answer.confidence <= 1 ? answer.confidence.toFixed(2) : null,
        reasons: Array.isArray(answer.reasons) ? answer.reasons.filter((reason): reason is string => typeof reason === 'string').map((reason) => reason.slice(0, 200)).slice(0, 5) : [],
      };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return { summary: fallback, ai: false, confidence: null, reasons: [] };
    }
  }
}
