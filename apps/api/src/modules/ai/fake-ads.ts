// M13-04: the fake provider's Ads agent (no real model). Step 1 reads the pacing figures
// (ads.pacingFigures); when it may change budgets (ads.setDailyBudget offered) it asks for the
// day's suggested changes exactly as the figures give them; then it answers with a short summary.
// Deterministic: it only repeats ids and amounts the tool gave it.
import type { ProviderRequest } from './providers.js';

export const ADS_FIGURES_TOOL = 'ads.pacingFigures';
export const ADS_SET_BUDGET_TOOL = 'ads.setDailyBudget';

type Figures = { suggestions?: { adCampaignId: string; dailyBudget: string }[] };

function resultOf(request: ProviderRequest, tool: string): { outcome: string; body: unknown } | null {
  for (const message of [...request.messages].reverse()) {
    if (!message.content.startsWith(`Result of ${tool}`)) continue;
    const outcome = /^Result of [^:]+: (\w+)/.exec(message.content)?.[1] ?? '';
    const body = /<data[^>]*>\n([\s\S]*)\n<\/data>/.exec(message.content)?.[1];
    try {
      return { outcome, body: body ? JSON.parse(body.replace(/&lt;/g, '<')) : null };
    } catch {
      return { outcome, body: null };
    }
  }
  return null;
}

/** One step of the fake Ads agent's pacing run. */
export function fakeAdsStep(request: ProviderRequest, step: number): Record<string, unknown> {
  const tools = (request.meta?.tools as string[] | undefined) ?? [];
  const figures = resultOf(request, ADS_FIGURES_TOOL);
  if (!figures) {
    if (step >= 3) return { action: 'final', answer: { summary: 'No pacing figures.' } };
    return { action: 'tool', tool: ADS_FIGURES_TOOL, input: {} };
  }
  const suggestions = (figures.body as Figures | null)?.suggestions ?? [];
  const asked = resultOf(request, ADS_SET_BUDGET_TOOL);
  if (!asked && tools.includes(ADS_SET_BUDGET_TOOL) && suggestions.length > 0) {
    return { action: 'tool', tool: ADS_SET_BUDGET_TOOL, input: { changes: suggestions.slice(0, 10).map((item) => ({ adCampaignId: item.adCampaignId, dailyBudget: item.dailyBudget })) } };
  }
  return {
    action: 'final',
    answer: { summary: asked ? `Asked for ${suggestions.length} budget changes (${asked.outcome}).` : `${suggestions.length} budget changes suggested.`, changes: asked ? suggestions.length : 0 },
  };
}
