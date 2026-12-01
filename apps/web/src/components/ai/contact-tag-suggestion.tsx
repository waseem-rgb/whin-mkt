'use client';

import { Button, Card, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';

/** M02-03: one AI suggestion as the API sends it. */
export type Suggestion = {
  id: string;
  agent: string;
  agentName: string;
  proposed: unknown;
  confidence: string;
  reasons: { code: string; params: Record<string, string | number> }[];
  status: 'proposed' | 'accepted' | 'changed' | 'dismissed' | 'undone';
  finalValue: unknown;
  undoSecondsLeft: number;
};

const TAG = /^[a-z0-9][a-z0-9-]{1,29}$/;
const tagsOf = (value: unknown) => (Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === 'string') : []);

/**
 * M02-03: the AI chip on a contact: "Suggest tags with AI" asks the Audience agent; the chip shows
 * the tags, confidence and why; Accept adds them, Change lets the person edit them first, Dismiss
 * drops them; Undo for 30 seconds removes exactly what was added.
 */
export function ContactTagSuggestion(props: { contactId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | undefined>();
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await api<{ items: Suggestion[] }>(`/v1/ai/suggestions?targetType=contact_tags&targetId=${encodeURIComponent(props.contactId)}`);
    if (result.ok) setSuggestion(result.data.items[0] ?? null);
  }, [props.contactId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function call(path: string, body: Record<string, unknown> = {}): Promise<Suggestion | null> {
    setBusy(true);
    setProblem(null);
    const result = await api<Suggestion>(path, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem.message || t('copilot.failed'));
      return null;
    }
    return result.data;
  }

  async function suggest() {
    const made = await call('/v1/ai/suggestions/contact-tags', { contactId: props.contactId });
    if (made) setSuggestion(made);
  }

  async function decide(action: 'accept' | 'dismiss' | 'undo', value?: string[]) {
    if (!suggestion) return;
    const decided = await call(`/v1/ai/suggestions/${suggestion.id}/${value ? 'change' : action}`, value ? { value } : {});
    if (!decided) return;
    setEditing(null);
    if (decided.status === 'dismissed') {
      setSuggestion(null);
      toast.show({ tone: 'info', message: t('copilot.chip.dismissed') });
    } else if (decided.status === 'undone') {
      setSuggestion(null);
      toast.show({ tone: 'info', message: t('copilot.chip.undone') });
    } else setSuggestion(decided);
    if (decided.status !== 'dismissed') router.refresh();
  }

  function saveChange() {
    const tags = (editing ?? '')
      .split(',')
      .map((tag) => tag.trim().toLowerCase())
      .filter(Boolean);
    if (!tags.length || tags.length > 3 || tags.some((tag) => !TAG.test(tag))) {
      setEditError(t('copilot.tags.invalid'));
      return;
    }
    setEditError(undefined);
    void decide('accept', tags);
  }

  const labels = {
    level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') },
    why: t('copilot.chip.why'),
    accept: t('copilot.chip.accept'),
    change: t('copilot.chip.change'),
    dismiss: t('copilot.chip.dismiss'),
    accepted: t('copilot.chip.accepted'),
    undoFor: (seconds: number) => t('copilot.chip.undoFor', { seconds }),
  };
  const reasons = (suggestion?.reasons ?? []).map((reason) => t(`copilot.reason.${reason.code.replace(/_/g, '-')}` as MessageKey, reason.params));
  // The agent's name in the person's language (Settings → AI & agents uses the same words).
  const agentLabel = (item: Suggestion) => {
    const key = `ai.agent.${item.agent}` as MessageKey;
    const text = t(key);
    return text === key ? item.agentName : text;
  };
  const shown = suggestion && (suggestion.status === 'proposed' || suggestion.undoSecondsLeft > 0);

  return (
    <Card title={t('copilot.tags.title')} icon="ai" className="contact-ai-tags">
      {shown ? (
        <AiChip
          title={`${t('copilot.tags.title')} · ${agentLabel(suggestion)}`}
          confidence={suggestion.confidence}
          reasons={reasons}
          labels={labels}
          state={suggestion.status === 'proposed' ? 'open' : 'accepted'}
          busy={busy}
          undoSeconds={suggestion.status === 'proposed' ? 30 : suggestion.undoSecondsLeft}
          onAccept={editing === null ? () => void decide('accept') : undefined}
          onChange={() => setEditing(tagsOf(suggestion.proposed).join(', '))}
          onDismiss={() => void decide('dismiss')}
          onUndo={() => void decide('undo')}
        >
          <bdi>{tagsOf(suggestion.status === 'proposed' ? suggestion.proposed : suggestion.finalValue).join(', ')}</bdi>
        </AiChip>
      ) : (
        <Button icon="ai" onClick={() => void suggest()} loading={busy}>
          {t('copilot.tags.suggest')}
        </Button>
      )}
      {editing !== null && suggestion?.status === 'proposed' && (
        <div className="contact-ai-tags-edit">
          <TextField label={t('copilot.tags.change')} value={editing} error={editError} onChange={(event) => setEditing(event.target.value)} dir="ltr" />
          <div className="ai-chip-actions">
            <Button variant="primary" size="sm" onClick={saveChange} loading={busy}>
              {t('copilot.tags.save')}
            </Button>
            <Button size="sm" onClick={() => setEditing(null)} disabled={busy}>
              {t('copilot.tags.cancel')}
            </Button>
          </div>
        </div>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
    </Card>
  );
}
