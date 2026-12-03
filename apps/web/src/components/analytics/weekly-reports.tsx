'use client';

import { Button, buttonClass, Card, CheckboxField, EmptyState, PageHeader, SelectField, StatusChip, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { ACTION_LINKS, type ReportItem, type ReportSettings, type ReportsOverview, type WeeklyReport } from '@/lib/analytics';
import { api } from '@/lib/api-client';
import { useCopilot } from '../copilot/copilot';
import { AnalyticsNav, keyPart } from './analytics-bits';

const OUTCOMES = ['agent_off', 'agent_daily_cap', 'ai_budget_reached', 'ai_unavailable', 'ai_invalid_output', 'invalid_answer', 'agent_step_limit', 'instruction_like'];

/** Keeps a date (2026-11-23) left to right inside Arabic text. */
const isolate = (text: string) => `\u2066${text}\u2069`;

const STATUS_TONES = { ready: 'success', running: 'info', failed: 'error', skipped: 'warning', held: 'warning' } as const;

function StatusOf(props: { item: ReportItem }) {
  const { t } = useI18n();
  return <StatusChip tone={STATUS_TONES[props.item.status]}>{t(`report.status.${props.item.status}` as MessageKey)}</StatusChip>;
}

/**
 * M10-05: Analytics › Weekly report. The schedule (day and hour in the company's time zone, the
 * Inbox copy's language; company:edit), my email subscription, "Run now" (Owner, Marketing manager)
 * and the reports written so far.
 */
export function WeeklyReportsPage(props: { first: ReportsOverview }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [overview, setOverview] = useState(props.first);
  const [settings, setSettings] = useState<ReportSettings>(props.first.settings);
  const [busy, setBusy] = useState<'save' | 'run' | 'subscribe' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function saveSettings() {
    setBusy('save');
    const result = await api<ReportSettings>('/v1/analytics/weekly-reports/settings', { method: 'PUT', body: { enabled: settings.enabled, weekday: settings.weekday, hour: settings.hour, language: settings.language } });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setSettings(result.data);
    toast.show({ tone: 'success', message: t('report.settingsSaved') });
  }

  async function subscribe(subscribed: boolean) {
    setBusy('subscribe');
    const result = await api<{ subscribed: boolean }>('/v1/analytics/weekly-reports/subscription', { method: 'PUT', body: { subscribed } });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setOverview({ ...overview, subscribed: result.data.subscribed });
    toast.show({ tone: 'success', message: t(result.data.subscribed ? 'report.subscribedToast' : 'report.unsubscribedToast') });
  }

  async function runNow() {
    setBusy('run');
    setProblem(null);
    const result = await api<WeeklyReport>('/v1/analytics/weekly-reports/run', { method: 'POST' });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem.message);
      router.refresh();
      return;
    }
    toast.show({ tone: 'success', message: t('report.ranToast') });
    router.push(`/analytics/reports/${result.data.id}`);
  }

  const weekdays = [1, 2, 3, 4, 5, 6, 7].map((day) => ({ value: String(day), label: t(`report.weekday.${day}` as MessageKey) }));
  const hours = Array.from({ length: 24 }, (_value, hour) => ({ value: String(hour), label: `${String(hour).padStart(2, '0')}:00` }));
  const languages = (['en', 'ar', 'hi'] as const).map((language) => ({ value: language, label: t(`report.language.${language}` as MessageKey) }));

  return (
    <div className="analytics-page">
      <PageHeader
        title={t('analytics.title')}
        subtitle={t('report.subtitle')}
        actions={
          overview.canRunNow ? (
            <Button variant="primary" icon="ai" loading={busy === 'run'} onClick={() => void runNow()}>
              {t('report.runNow')}
            </Button>
          ) : undefined
        }
      />
      <AnalyticsNav current="reports" />
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      <Card title={t('report.scheduleTitle')} icon="calendar">
        <div className="analytics-grid">
          <SelectField label={t('report.weekdayLabel')} value={String(settings.weekday)} options={weekdays} disabled={!overview.canEditSettings} onChange={(event) => setSettings({ ...settings, weekday: Number(event.target.value) })} />
          <SelectField label={t('report.hourLabel')} value={String(settings.hour)} options={hours} disabled={!overview.canEditSettings} onChange={(event) => setSettings({ ...settings, hour: Number(event.target.value) })} />
          <SelectField label={t('report.languageLabel')} value={settings.language} options={languages} disabled={!overview.canEditSettings} onChange={(event) => setSettings({ ...settings, language: event.target.value as ReportSettings['language'] })} />
        </div>
        <CheckboxField label={t('report.enabled')} checked={settings.enabled} disabled={!overview.canEditSettings} onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })} />
        <p className="muted">{t('report.scheduleHelp', { zone: overview.timeZone })}</p>
        {overview.canEditSettings ? (
          <Button variant="primary" icon="save" loading={busy === 'save'} onClick={() => void saveSettings()}>
            {t('report.saveSettings')}
          </Button>
        ) : (
          <p className="muted">{t('report.settingsReadOnly')}</p>
        )}
      </Card>
      <Card title={t('report.emailTitle')} icon="mail">
        <p>{overview.subscribed ? t('report.subscribedText') : t('report.notSubscribedText')}</p>
        <Button loading={busy === 'subscribe'} onClick={() => void subscribe(!overview.subscribed)}>
          {overview.subscribed ? t('report.unsubscribe') : t('report.subscribe')}
        </Button>
      </Card>
      <Card title={t('report.listTitle')} icon="reports">
        {overview.items.length === 0 ? (
          <EmptyState title={t('report.noneTitle')} text={t('report.noneText')} />
        ) : (
          <div className="analytics-scroll">
            <table className="analytics-table">
              <caption className="sr-only">{t('report.listTitle')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('report.col.week')}</th>
                  <th scope="col">{t('report.col.status')}</th>
                  <th scope="col">{t('report.col.how')}</th>
                  <th scope="col">{t('report.col.emailed')}</th>
                  <th scope="col">{t('report.col.open')}</th>
                </tr>
              </thead>
              <tbody>
                {overview.items.map((item) => (
                  <tr key={item.id}>
                    <th scope="row">
                      <span className="ltr">
                        {item.from} – {item.to}
                      </span>
                    </th>
                    <td>
                      <StatusOf item={item} />
                      {item.outcomeCode && <span className="muted"> {OUTCOMES.includes(item.outcomeCode) ? t(`report.outcome.${keyPart(item.outcomeCode)}` as MessageKey) : t('report.outcome.other')}</span>}
                    </td>
                    <td>{item.sample ? t('report.sample') : t(`report.trigger.${item.trigger}` as MessageKey)}</td>
                    <td className="ltr">{item.emailed}</td>
                    <td>
                      {(item.status === 'ready' || item.status === 'held') && (
                        <Link href={`/analytics/reports/${item.id}`} className={buttonClass('outline', 'sm')}>
                          {t('report.open')}
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/** M10-05: one weekly report, in my language when it was written in it, with the AI chip. */
export function WeeklyReportPage(props: { report: WeeklyReport; canRelease?: boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const copilot = useCopilot();
  const [report, setReport] = useState(props.report);
  const [releasing, setReleasing] = useState(false);

  /** CW-2 (WD-130): a person checked the held report and releases it (Inbox notice and emails). */
  async function release() {
    setReleasing(true);
    const result = await api<WeeklyReport>(`/v1/analytics/weekly-reports/${report.id}/release`, { method: 'POST' });
    setReleasing(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setReport(result.data);
    toast.show({ tone: 'success', message: t('report.releasedToast') });
  }

  const texts = report.texts;
  const sections: [MessageKey, string[]][] = texts
    ? [
        ['report.changes', texts.changes],
        ['report.best', texts.best],
        ['report.worst', texts.worst],
        ['report.anomalies', texts.anomalies],
      ]
    : [];
  return (
    <div className="analytics-page">
      <PageHeader
        title={t('report.title', { from: isolate(report.from), to: isolate(report.to) })}
        subtitle={t('report.byAgent', { name: report.onBehalfOf ?? '—' })}
        actions={
          <>
            <Link href="/analytics/reports" className={buttonClass('outline')}>
              {t('report.back')}
            </Link>
            {copilot.enabled && (
              <Button variant="primary" icon="ai" onClick={() => copilot.open(t('report.askQuestion', { from: report.from, to: report.to }))}>
                {t('report.ask')}
              </Button>
            )}
          </>
        }
      />
      <AnalyticsNav current="reports" />
      {report.status === 'held' && (
        <Card title={t('report.heldTitle')} icon="warning">
          <p role="alert">{t('report.heldText')}</p>
          {props.canRelease && (
            <Button variant="primary" loading={releasing} onClick={() => void release()}>
              {t('report.release')}
            </Button>
          )}
        </Card>
      )}
      {report.shownLanguage !== locale && <p className="muted">{t('report.otherLanguage', { language: t(`report.language.${report.shownLanguage}` as MessageKey) })}</p>}
      {!texts ? (
        <EmptyState title={t('report.notReady')} />
      ) : (
        <div dir={report.shownLanguage === 'ar' ? 'rtl' : 'ltr'} lang={report.shownLanguage} className="analytics-page">
          <AiChip
            title={t('report.chipTitle')}
            confidence={report.confidence}
            reasons={texts.reasons}
            labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why') }}
          >
            <bdi>{texts.summary}</bdi>
          </AiChip>
          <div className="report-sections">
            {sections.map(([title, lines]) => (
              <Card key={title} title={t(title)}>
                {lines.length ? (
                  <ul>
                    {lines.map((line) => (
                      <li key={line}>
                        <bdi>{line}</bdi>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">{t('report.nothing')}</p>
                )}
              </Card>
            ))}
          </div>
          <Card title={t('report.actions')} icon="ai">
            <p className="muted">{t('report.draftsOnly')}</p>
            <ul className="report-actions">
              {texts.actions.map((action) => (
                <li key={action.title}>
                  <h3>
                    <bdi>{action.title}</bdi>
                  </h3>
                  <p>
                    <bdi>{action.why}</bdi>
                  </p>
                  <Link href={ACTION_LINKS[action.link] ?? '/analytics'} className={buttonClass('outline', 'sm')}>
                    {t(`report.link.${action.link}` as MessageKey)}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </div>
  );
}
