'use client';

import { Button, Card, CheckboxField, PageHeader, SelectField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { Briefing, BriefingState, ReportChannel } from '@/lib/insights';
import { InsightsNav } from './insights-bits';

const CHANNEL_LABELS: Record<ReportChannel, MessageKey> = { in_app: 'insights.reports.channel.inApp', email: 'insights.reports.channel.email', slack: 'insights.reports.channel.slack', whatsapp: 'insights.reports.channel.whatsapp' };
const VOICES: Record<'en' | 'ar' | 'hi', string> = { en: 'en-IN', ar: 'ar-AE', hi: 'hi-IN' };
const pad = (hour: number) => (hour < 10 ? '0' : '') + String(hour) + ':00';

/**
 * M25-06: my daily AI briefing. Yesterday against the day before, my open alerts and what waits for
 * my approval (Approve uses the Inbox's own rules). Listen reads it aloud with the device's own
 * text-to-speech: free, and nothing leaves the device.
 */
export function BriefingPage(props: { first: BriefingState }) {
  const { t } = useI18n();
  const toast = useToast();
  const [state, setState] = useState(props.first);
  const [busy, setBusy] = useState(false);
  const [canSpeak, setCanSpeak] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const briefing = state.briefing;

  useEffect(() => {
    setCanSpeak(typeof window !== 'undefined' && 'speechSynthesis' in window);
  }, []);

  async function saveSettings(next: BriefingState['settings']) {
    setBusy(true);
    const result = await api<BriefingState['settings']>('/v1/insights/briefing/settings', { method: 'PUT', body: next });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.fields[0]?.message ?? result.problem.message });
      return;
    }
    setState({ ...state, settings: result.data });
    toast.show({ tone: 'success', message: t('insights.briefing.saved') });
  }

  async function makeNow() {
    setBusy(true);
    const result = await api<Briefing>('/v1/insights/briefing/now', { method: 'POST' });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setState({ ...state, briefing: result.data });
  }

  async function approve(id: string) {
    const result = await api(`/v1/inbox/${id}/approve`, { method: 'POST', body: {} });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('insights.briefing.approved') });
    if (briefing) setState({ ...state, briefing: { ...briefing, approvals: briefing.approvals.filter((item) => item.id !== id) } });
  }

  function listen() {
    if (!briefing || !canSpeak) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const lines = [briefing.summary, ...briefing.anomalies.map((alert) => alert.text)];
    const utterance = new SpeechSynthesisUtterance(lines.join(' '));
    utterance.lang = VOICES[briefing.language];
    utterance.onend = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  return (
    <div className="insights-page">
      <PageHeader title={t('insights.title')} subtitle={t('insights.briefing.subtitle')} />
      <InsightsNav current="briefing" />
      <Card title={t('insights.briefing.settings')}>
        <div className="insights-form-row">
          <CheckboxField label={t('insights.briefing.enabled')} checked={state.settings.enabled} disabled={busy} onChange={(event) => void saveSettings({ ...state.settings, enabled: event.target.checked })} />
          <SelectField label={t('insights.briefing.hour')} value={String(state.settings.hour)} disabled={busy} options={Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: pad(hour) }))} onChange={(event) => void saveSettings({ ...state.settings, hour: Number(event.target.value) })} />
        </div>
        <fieldset className="insights-fieldset">
          <legend>{t('insights.reports.channels')}</legend>
          {state.channels.map((channel) => (
            <CheckboxField
              key={channel}
              label={t(CHANNEL_LABELS[channel])}
              checked={state.settings.channels.includes(channel)}
              disabled={busy || (state.settings.channels.length === 1 && state.settings.channels.includes(channel))}
              onChange={(event) => void saveSettings({ ...state.settings, channels: event.target.checked ? [...state.settings.channels, channel] : state.settings.channels.filter((item) => item !== channel) })}
            />
          ))}
          <p className="muted">{t('insights.reports.practiceHint')}</p>
        </fieldset>
      </Card>
      <Card title={briefing ? t('insights.briefing.of', { day: briefing.day }) : t('insights.briefing.title')}>
        <div className="insights-form-row">
          <Button variant="outline" icon="refresh" disabled={busy} onClick={() => void makeNow()}>
            {busy ? t('insights.briefing.making') : t('insights.briefing.now')}
          </Button>
          {briefing && canSpeak ? (
            <Button variant="outline" icon={speaking ? 'close' : 'bell-ring'} onClick={listen}>
              {speaking ? t('insights.briefing.stop') : t('insights.briefing.listen')}
            </Button>
          ) : null}
        </div>
        {!briefing ? (
          <p className="muted">{t('insights.briefing.none')}</p>
        ) : (
          <div className="insights-answer" lang={briefing.language} dir={briefing.language === 'ar' ? 'rtl' : 'ltr'}>
            {briefing.ai ? (
              <AiChip title={t('insights.briefing.aiTitle')} confidence={briefing.confidence} reasons={briefing.reasons} labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why') }}>
                <p>{briefing.summary}</p>
              </AiChip>
            ) : (
              <p>{briefing.summary}</p>
            )}
            {briefing.figures.length ? (
              <dl className="insights-figures">
                {briefing.figures.map((figure) => (
                  <div key={figure.label}>
                    <dt>{figure.label}</dt>
                    <dd>
                      <strong>{figure.valueText}</strong>
                      {figure.previousText !== null ? <span className="muted"> {t('insights.briefing.before', { value: figure.previousText })}</span> : null}
                      {figure.change ? <span className={figure.direction === 'down' ? 'insights-down' : 'insights-up'}> {figure.change}</span> : null}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <h3>{t('insights.briefing.alerts')}</h3>
            {briefing.anomalies.length ? (
              <ul>
                {briefing.anomalies.map((alert) => (
                  <li key={alert.id}>{alert.text}</li>
                ))}
              </ul>
            ) : (
              <p className="muted">{t('insights.briefing.noAlerts')}</p>
            )}
            <h3>{t('insights.briefing.approvals')}</h3>
            {briefing.approvals.length ? (
              <ul className="insights-report-list">
                {briefing.approvals.map((item) => (
                  <li key={item.id}>
                    <div className="insights-report-head">
                      <Link href={`/inbox/${item.id}`}>
                        <bdi>{item.title}</bdi>
                      </Link>
                      <span className="muted">{item.typeName}</span>
                    </div>
                    <div className="insights-form-row">
                      <Button size="sm" variant="primary" icon="check" onClick={() => void approve(item.id)}>
                        {item.notice ? t('insights.briefing.acknowledge') : t('insights.briefing.approve')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">{t('insights.briefing.noApprovals')}</p>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
