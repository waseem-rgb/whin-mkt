// M02-07: the evaluation report, as JSON (for tools) and Markdown (for people), written to
// docs/reviews/ai-eval-<date>-<provider>.{json,md}; and the cost estimate printed before a live run.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FALLBACK_PRICE, PRICES } from '../src/modules/ai/ai-config.js';
import { type EvalAgent, type EvalReport, type GoldenSet, modelCases } from './runner.js';

export const REVIEWS_DIRECTORY = new URL('../../../docs/reviews/', import.meta.url).pathname;

const percent = (value: number) => `${Math.round(value * 1000) / 10} %`;
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function reportMarkdown(report: EvalReport): string {
  const lines = [
    `# AI evaluation, ${report.date}, ${report.provider}`,
    '',
    `- Result: **${report.passed ? 'Passed' : 'Failed'}** (every property must reach its threshold)`,
    `- Provider: ${report.provider} · model: ${report.model}`,
    `- Cost of this run: USD ${report.cost}`,
    `- Golden sets: apps/api/eval/golden/*.json · runner: apps/api/eval/runner.ts`,
    '',
  ];
  for (const agent of report.agents) {
    lines.push(`## ${agent.agent} agent: ${agent.passed ? 'Passed' : 'Failed'}`, '', `${agent.cases} cases (${agent.modelCases} call the model).`, '', '| Property | Passed | Score | Threshold | Result |', '|---|---|---|---|---|');
    for (const [name, item] of Object.entries(agent.properties)) lines.push(`| ${name} | ${item.passed} / ${item.total} | ${percent(item.score)} | ${percent(item.threshold)} | ${item.ok ? 'OK' : 'Below threshold'} |`);
    lines.push('');
    if (agent.failures.length) {
      lines.push('Failures:', '', '| Case | Language | Property | Detail |', '|---|---|---|---|');
      for (const failure of agent.failures) lines.push(`| ${failure.case} | ${failure.language} | ${failure.property} | ${cell(failure.detail)} |`);
      lines.push('');
    }
  }
  return lines.join('\n');
}

/** Writes both files; returns the Markdown file's path. */
export function writeReport(report: EvalReport, directory = REVIEWS_DIRECTORY): string {
  mkdirSync(directory, { recursive: true });
  // A run of only some agents (--agents) gets its own name, so it never overwrites a full run.
  const all = ['audience', 'content', 'copilot', 'strategist'];
  const names = report.agents.map((agent) => agent.agent);
  const subset = all.every((name) => names.includes(name as never)) ? '' : `-${names.join('-')}`;
  const base = join(directory, `ai-eval-${report.date}-${report.provider}${subset}`);
  writeFileSync(`${base}.json`, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(`${base}.md`, `${reportMarkdown(report)}\n`);
  return `${base}.md`;
}

/** Rough tokens a model case uses: two to three steps of the agent's instructions plus answers. */
export const ESTIMATE_PER_CASE = { inputTokens: 9_000, outputTokens: 900 };

/** The estimated cost of a live run in USD (a decimal string), from the price table. */
export function estimateCost(provider: string, model: string, sets: Partial<Record<EvalAgent, GoldenSet>>): { cases: number; cost: string } {
  const cases = Object.values(sets).reduce((sum, set) => sum + (set ? modelCases(set).length : 0), 0);
  const price = PRICES[`${provider}:${model}`] ?? FALLBACK_PRICE;
  // Prices are per million tokens: micro-dollars = tokens × price.
  const micro = (tokens: number, perMillion: string) => {
    const [whole = '0', fraction = ''] = perMillion.split('.');
    return BigInt(tokens) * (BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2))) / 100n;
  };
  const total = micro(cases * ESTIMATE_PER_CASE.inputTokens, price.input) + micro(cases * ESTIMATE_PER_CASE.outputTokens, price.output);
  return { cases, cost: `${total / 1_000_000n}.${(total % 1_000_000n).toString().padStart(6, '0')}` };
}
