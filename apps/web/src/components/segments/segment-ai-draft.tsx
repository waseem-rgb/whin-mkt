'use client';

import { Button, Card, TextAreaField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import { useState } from 'react';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { MessageKey } from '@/i18n/catalogue';
import { api } from '@/lib/api-client';
import type { Purpose } from '@/lib/contacts';
import type { RuleDocument } from '@/lib/segments';

/** M01-07: a draft as POST /v1/segments/draft answers it (nothing is saved). */
export type SegmentDraft = {
  runId: string;
  rules: RuleDocument;
  marketableFor: Purpose[];
  explanation: string;
  description: string;
  confidence: string;
  reasons: string[];
  notCovered: string[];
  warnings: { code: string; params: Record<string, string | number> }[];
  preview: { count: number; matched: number; excluded: number };
};

export type BuilderSnapshot = { rules: RuleDocument; marketableFor: Purpose[] };

export const MAX_PROMPT = 500;

/** "Change": the person edits the loaded rows, starting at the first box. */
function focusFirstRule() {
  document.querySelector<HTMLElement>('.segment-rules-card select, .segment-rules-card input')?.focus();
}

/**
 * M01-07: "Describe your audience" → the Audience agent drafts rules → an AI chip to review them
 * (confidence, why, the rules in plain words, the count). Accept or Change loads the rules into the
 * builder rows (not saved: the person checks, edits and saves as usual); Dismiss leaves the builder
 * as it was; Undo (30 s) puts the previous rules back.
 */
export function SegmentAiDraft(props: {
  brandId: string;
  grouping: Grouping;
  initialPrompt?: string;
  /** Loads rules into the builder; returns what was there before (for Undo). */
  onLoad: (rules: RuleDocument, marketableFor: Purpose[]) => BuilderSnapshot;
  onRestore: (snapshot: BuilderSnapshot) => void;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [prompt, setPrompt] = useState(props.initialPrompt ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState<SegmentDraft | null>(null);
  const [loaded, setLoaded] = useState<{ before: BuilderSnapshot; changed: boolean } | null>(null);
  const count = (value: number) => formatNumber(value, props.grouping);

  async function ask() {
    const text = prompt.trim();
    if (!text) {
      setProblem(t('segmentDraft.promptRequired'));
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await api<SegmentDraft>('/v1/segments/draft', { method: 'POST', body: { prompt: text, language: locale, ...(props.brandId ? { brandId: props.brandId } : {}) } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem.message || t('segmentDraft.failed'));
      return;
    }
    setDraft(result.data);
    setLoaded(null);
  }

  function load(changed: boolean) {
    if (!draft) return;
    const before = props.onLoad(draft.rules, draft.marketableFor);
    setLoaded({ before, changed });
    toast.show({ tone: 'info', message: t(changed ? 'segmentDraft.changeToast' : 'segmentDraft.loadedToast') });
    if (changed) window.setTimeout(focusFirstRule, 50);
  }

  function undo() {
    if (!loaded) return;
    props.onRestore(loaded.before);
    setLoaded(null);
    toast.show({ tone: 'info', message: t('segmentDraft.undone') });
  }

  function dismiss() {
    setDraft(null);
    toast.show({ tone: 'info', message: t('segmentDraft.dismissed') });
  }

  const warningText = (warning: SegmentDraft['warnings'][number]) => {
    const key = `segmentDraft.warning.${warning.code.replace(/_/g, '-')}` as MessageKey;
    const text = t(key, warning.params);
    return text === key ? null : text;
  };
  const reasons = draft ? [...draft.reasons, ...draft.warnings.map(warningText).filter((text): text is string => Boolean(text))] : [];

  return (
    <Card title={t('segmentDraft.title')} icon="ai" className="segment-ai-draft">
      <p className="muted">{t('segmentDraft.intro')}</p>
      <div className="segment-ai-draft-ask">
        <TextAreaField
          label={t('segmentDraft.label')}
          wide
          rows={2}
          maxLength={MAX_PROMPT}
          placeholder={t('segmentDraft.placeholder')}
          help={t('segmentDraft.examples')}
          value={prompt}
          error={problem ?? undefined}
          onChange={(event) => (setPrompt(event.target.value), setProblem(null))}
        />
        <Button icon="ai" onClick={() => void ask()} loading={busy}>
          {t(draft ? 'segmentDraft.again' : 'segmentDraft.draft')}
        </Button>
      </div>
      {busy && (
        <p className="muted small" role="status">
          {t('segmentDraft.working')}
        </p>
      )}
      {draft && (
        <AiChip
          title={t('segmentDraft.chipTitle')}
          confidence={draft.confidence}
          reasons={reasons}
          reasonsOpen={draft.warnings.length > 0}
          labels={{
            level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') },
            why: t('copilot.chip.why'),
            accept: t('copilot.chip.accept'),
            change: t('copilot.chip.change'),
            dismiss: t('copilot.chip.dismiss'),
            accepted: t(loaded?.changed ? 'segmentDraft.loadedChange' : 'segmentDraft.loaded'),
            undoFor: (seconds: number) => t('copilot.chip.undoFor', { seconds }),
          }}
          state={loaded ? 'accepted' : 'open'}
          undoSeconds={30}
          onAccept={() => load(false)}
          onChange={() => load(true)}
          onDismiss={dismiss}
          onUndo={undo}
        >
          <p className="segment-ai-draft-explanation">{draft.explanation}</p>
          <p className="segment-ai-draft-rules">
            <span className="muted small">{t('segmentDraft.rules')}</span> <bdi>{draft.description}</bdi>
          </p>
          <p className="segment-ai-draft-count">
            <strong className="num">{count(draft.preview.count)}</strong> {t('segmentDraft.count')}
            {draft.preview.excluded > 0 && <span className="muted small"> · {t('segmentDraft.leftOut', { count: count(draft.preview.excluded) })}</span>}
          </p>
          {draft.notCovered.length > 0 && (
            <p className="muted small">
              {t('segmentDraft.notCovered')} <bdi>{draft.notCovered.join(' · ')}</bdi>
            </p>
          )}
        </AiChip>
      )}
    </Card>
  );
}
