'use client';

import { Button, Card, CheckboxField, PageHeader, SelectField, StatusChip, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { AnomalyAlert, AnomalyList, Sensitivity } from '@/lib/insights';
import { WhyButton } from './why';
import { InsightsNav } from './insights-bits';

const SENSITIVITY_LABELS: Record<Sensitivity, MessageKey> = { low: 'insights.alerts.sensitivity.low', normal: 'insights.alerts.sensitivity.normal', high: 'insights.alerts.sensitivity.high' };

/**
 * M25-07: anomaly alerts. Yesterday's leads, spend, cost per lead, email open rate and WhatsApp
 * read rate against the 28 days before; each unusual figure with its usual range, how far off it
 * is and its direction. Dismiss; settings (on/off, sensitivity) for company:edit.
 */
export function AlertsPage(props: { first: AnomalyList }) {
  const { t } = useI18n();
  const toast = useToast();
  const [list, setList] = useState(props.first);
  const [busy, setBusy] = useState(false);

  async function reload() {
    const result = await api<AnomalyList>('/v1/insights/anomalies');
    if (result.ok) setList(result.data);
  }

  async function saveSettings(next: AnomalyList['settings']) {
    setBusy(true);
    const result = await api<AnomalyList['settings']>('/v1/insights/anomalies/settings', { method: 'PUT', body: next });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('insights.alerts.settingsSaved') });
    setList({ ...list, settings: result.data });
  }

  async function checkNow() {
    setBusy(true);
    const result = await api<{ day: string; found: number }>('/v1/insights/anomalies/check', { method: 'POST' });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('insights.alerts.checked', { day: result.data.day, count: result.data.found }) });
    await reload();
  }

  async function dismiss(alert: AnomalyAlert) {
    const result = await api<AnomalyAlert>(`/v1/insights/anomalies/${alert.id}/dismiss`, { method: 'POST' });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('insights.alerts.dismissed') });
    await reload();
  }

  return (
    <div className="insights-page">
      <PageHeader title={t('insights.title')} subtitle={t('insights.alerts.subtitle')} />
      <InsightsNav current="alerts" />
      {list.canEdit ? (
        <Card title={t('insights.alerts.settings')}>
          <div className="insights-form-row">
            <CheckboxField label={t('insights.alerts.enabled')} checked={list.settings.enabled} disabled={busy} onChange={(event) => void saveSettings({ ...list.settings, enabled: event.target.checked })} />
            <SelectField label={t('insights.alerts.sensitivity')} value={list.settings.sensitivity} disabled={busy} options={(['low', 'normal', 'high'] as const).map((value) => ({ value, label: t(SENSITIVITY_LABELS[value]) }))} onChange={(event) => void saveSettings({ ...list.settings, sensitivity: event.target.value as Sensitivity })} />
            <Button variant="outline" icon="refresh" disabled={busy} onClick={() => void checkNow()}>
              {t('insights.alerts.checkNow')}
            </Button>
          </div>
          <p className="muted">{t('insights.alerts.how')}</p>
        </Card>
      ) : null}
      <Card title={t('insights.alerts.listTitle')}>
        {!list.visible ? (
          <p className="muted">{t('insights.alerts.notVisible')}</p>
        ) : list.items.length === 0 ? (
          <p className="muted">{t('insights.alerts.none')}</p>
        ) : (
          <ul className="insights-report-list">
            {list.items.map((alert) => (
              <AlertRow key={alert.id} alert={alert} onDismiss={() => void dismiss(alert)} extra={<WhyButton plan={alert.plan} />} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function AlertRow(props: { alert: AnomalyAlert; onDismiss: () => void; extra?: React.ReactNode }) {
  const { t } = useI18n();
  const { alert } = props;
  return (
    <li>
      <div className="insights-report-head">
        <strong>{alert.metricName}</strong>
        <bdi dir="ltr">{alert.day}</bdi>
        <StatusChip tone={alert.direction === 'up' ? 'warning' : 'info'}>{alert.direction === 'up' ? t('insights.alerts.up') : t('insights.alerts.down')}</StatusChip>
        {alert.status === 'dismissed' ? <StatusChip tone="neutral">{t('insights.alerts.dismissedStatus')}</StatusChip> : null}
      </div>
      <p>{alert.text}</p>
      <dl className="insights-facts">
        <dt>{t('insights.alerts.value')}</dt>
        <dd>{alert.valueText}</dd>
        <dt>{t('insights.alerts.expected')}</dt>
        <dd>{alert.expectedText}</dd>
        <dt>{t('insights.alerts.howFar')}</dt>
        <dd>{t('insights.alerts.spreads', { score: alert.score })}</dd>
      </dl>
      <div className="insights-form-row">
        {alert.status === 'open' ? (
          <Button size="sm" variant="outline" onClick={props.onDismiss}>
            {t('insights.alerts.dismiss')}
          </Button>
        ) : null}
        {props.extra}
      </div>
    </li>
  );
}
