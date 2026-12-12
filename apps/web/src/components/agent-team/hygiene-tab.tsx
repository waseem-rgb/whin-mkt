'use client';

import { Button, Card, EmptyState, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { HYGIENE_KINDS, HYGIENE_REVIEW, type HygieneOverview } from '@/lib/agent-team';

/**
 * M29-05: the Data hygiene agent's findings now (counts only) and the company's stale-consent age.
 * The agent runs from "Run an agent"; every fix it proposes asks first and can be undone.
 */
export function HygieneTab(props: { onRun: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [view, setView] = useState<HygieneOverview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [months, setMonths] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const result = await api<HygieneOverview>('/v1/agents/hygiene');
    if (!result.ok) return setFailed(result.problem.message);
    setView(result.data);
    setMonths(String(result.data.staleConsentMonths));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <EmptyState title={t('agentTeam.loadFailed')} text={failed} />;
  if (!view) return <p className="muted">{t('agentTeam.loading')}</p>;

  async function save() {
    setSaving(true);
    const result = await api<HygieneOverview>('/v1/agents/hygiene/settings', { method: 'PUT', body: { staleConsentMonths: Number(months) } });
    setSaving(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setView(result.data);
    toast.show({ tone: 'success', message: t('agentTeam.hygiene.saved') });
  }

  const total = HYGIENE_KINDS.reduce((sum, kind) => sum + view.counts[kind], 0);
  return (
    <div className="agent-team-stack">
      <Card title={t('agentTeam.hygiene.title')} titleAs="h2">
        <p className="muted">{t('agentTeam.hygiene.help')}</p>
        {total === 0 ? (
          <EmptyState title={t('agentTeam.hygiene.clean')} text={t('agentTeam.hygiene.cleanHelp')} />
        ) : (
          <ul className="agent-team-list">
            {HYGIENE_KINDS.map((kind) => (
              <li key={kind}>
                <strong>{view.counts[kind]}</strong> {t(`agentTeam.hygiene.kind.${kind}` as MessageKey)}
                {kind === 'duplicates' && view.counts.duplicates > 0 && (
                  <Link className="agent-team-inline-link" href={HYGIENE_REVIEW}>
                    {t('agentTeam.hygiene.openReview')}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
        <p role="note">{t('agentTeam.hygiene.safety')}</p>
        <div>
          <Button variant="outline" onClick={props.onRun}>
            {t('agentTeam.hygiene.run')}
          </Button>
        </div>
      </Card>
      <Card title={t('agentTeam.hygiene.settings')} titleAs="h2">
        {view.canConfigure ? (
          <div className="agent-team-stack">
            <TextField
              label={t('agentTeam.hygiene.months')}
              help={t('agentTeam.hygiene.monthsHelp', { min: view.limits.min, max: view.limits.max })}
              inputMode="numeric"
              dir="ltr"
              value={months}
              onChange={(event) => setMonths(event.target.value)}
            />
            <div>
              <Button onClick={() => void save()} disabled={saving}>
                {t('agentTeam.hygiene.save')}
              </Button>
            </div>
          </div>
        ) : (
          <p>{t('agentTeam.hygiene.monthsNow', { months: view.staleConsentMonths })}</p>
        )}
      </Card>
    </div>
  );
}
