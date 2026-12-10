'use client';

import { Button, Card, CheckboxField, ConfirmDialog, PageHeader, SelectField, StatusChip, TextField, type Tone, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { DeliveryStatus, ReportChannel, ReportFrequency, ReportList, ScheduledReport } from '@/lib/insights';
import { AnswerView } from './ask';
import { InsightsNav } from './insights-bits';

const CHANNEL_LABELS: Record<ReportChannel, MessageKey> = { in_app: 'insights.reports.channel.inApp', email: 'insights.reports.channel.email', slack: 'insights.reports.channel.slack', whatsapp: 'insights.reports.channel.whatsapp' };
const FREQUENCY_LABELS: Record<ReportFrequency, MessageKey> = { daily: 'insights.reports.frequency.daily', weekly: 'insights.reports.frequency.weekly', monthly: 'insights.reports.frequency.monthly' };
const WEEKDAY_LABELS: MessageKey[] = ['insights.reports.weekday.1', 'insights.reports.weekday.2', 'insights.reports.weekday.3', 'insights.reports.weekday.4', 'insights.reports.weekday.5', 'insights.reports.weekday.6', 'insights.reports.weekday.7'];
const LANGUAGE_LABELS: Record<'en' | 'ar' | 'hi', MessageKey> = { en: 'insights.reports.language.en', ar: 'insights.reports.language.ar', hi: 'insights.reports.language.hi' };
const DELIVERY: Record<DeliveryStatus, { tone: Tone; label: MessageKey }> = {
  sent: { tone: 'success', label: 'insights.reports.delivery.sent' },
  practice: { tone: 'info', label: 'insights.reports.delivery.practice' },
  skipped: { tone: 'neutral', label: 'insights.reports.delivery.skipped' },
  failed: { tone: 'error', label: 'insights.reports.delivery.failed' },
};

type Draft = { id: string | null; name: string; questions: string[]; frequency: ReportFrequency; weekday: number; monthDay: number; hour: number; language: 'en' | 'ar' | 'hi'; channels: ReportChannel[]; recipients: string[] };

const blank = (language: 'en' | 'ar' | 'hi'): Draft => ({ id: null, name: '', questions: [''], frequency: 'weekly', weekday: 1, monthDay: 1, hour: 8, language, channels: ['in_app', 'email'], recipients: [] });
const pad = (hour: number) => (hour < 10 ? '0' : '') + String(hour) + ':00';

/**
 * M25-05: scheduled AI reports. Managers (company:edit) set up reports of up to 5 questions, a
 * schedule, a language, channels and recipients; Run now, pause, change and delete. Everyone sees
 * their own copies here, answered with their own rights.
 */
export function ReportsPage(props: { first: ReportList }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [list, setList] = useState(props.first);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<ScheduledReport | null>(null);
  const language = (['en', 'ar', 'hi'] as const).find((each) => locale.startsWith(each)) ?? 'en';

  async function reload() {
    const result = await api<ReportList>('/v1/insights/reports');
    if (result.ok) setList(result.data);
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    setProblems({});
    const body = { name: draft.name, questions: draft.questions.filter((item) => item.trim()), frequency: draft.frequency, weekday: draft.weekday, monthDay: draft.monthDay, hour: draft.hour, language: draft.language, channels: draft.channels, recipients: draft.recipients };
    const result = draft.id ? await api<ScheduledReport>(`/v1/insights/reports/${draft.id}`, { method: 'PUT', body }) : await api<ScheduledReport>('/v1/insights/reports', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblems(Object.fromEntries(result.problem.fields.map((field) => [field.field, field.message])));
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('insights.reports.saved', { name: result.data.name }) });
    setDraft(null);
    await reload();
  }

  async function act(report: ScheduledReport, action: 'run' | 'pause' | 'resume') {
    setBusy(true);
    const result =
      action === 'run'
        ? await api(`/v1/insights/reports/${report.id}/run`, { method: 'POST' })
        : await api(`/v1/insights/reports/${report.id}/status`, { method: 'PUT', body: { status: action === 'pause' ? 'paused' : 'active' } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: action === 'run' ? t('insights.reports.ran', { name: report.name }) : action === 'pause' ? t('insights.reports.paused', { name: report.name }) : t('insights.reports.resumed', { name: report.name }) });
    await reload();
  }

  async function remove(report: ScheduledReport) {
    setDeleting(null);
    const result = await api(`/v1/insights/reports/${report.id}`, { method: 'DELETE' });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('insights.reports.deleted', { name: report.name }) });
    await reload();
  }

  const schedule = (report: ScheduledReport) =>
    report.frequency === 'weekly'
      ? t('insights.reports.scheduleWeekly', { day: t(WEEKDAY_LABELS[(report.weekday ?? 1) - 1]!), time: pad(report.hour) })
      : report.frequency === 'monthly'
        ? t('insights.reports.scheduleMonthly', { day: report.monthDay ?? 1, time: pad(report.hour) })
        : t('insights.reports.scheduleDaily', { time: pad(report.hour) });

  return (
    <div className="insights-page">
      <PageHeader
        title={t('insights.title')}
        subtitle={t('insights.reports.subtitle')}
        actions={
          list.canManage && !draft ? (
            <Button variant="primary" icon="add" onClick={() => setDraft(blank(language))}>
              {t('insights.reports.new')}
            </Button>
          ) : null
        }
      />
      <InsightsNav current="reports" />
      {draft ? (
        <Card title={draft.id ? t('insights.reports.editTitle') : t('insights.reports.newTitle')}>
          <div className="insights-report-form">
            <TextField label={t('insights.reports.name')} value={draft.name} maxLength={120} error={problems.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            <fieldset className="insights-fieldset">
              <legend>{t('insights.reports.questions')}</legend>
              {draft.questions.map((question, index) => (
                <TextField
                  key={index}
                  label={t('insights.reports.question', { n: index + 1 })}
                  value={question}
                  maxLength={500}
                  dir="auto"
                  error={problems[`questions.${index}`] ?? (index === 0 ? problems.questions : undefined)}
                  onChange={(event) => setDraft({ ...draft, questions: draft.questions.map((item, at) => (at === index ? event.target.value : item)) })}
                />
              ))}
              {draft.questions.length < 5 ? (
                <Button variant="outline" size="sm" icon="add" onClick={() => setDraft({ ...draft, questions: [...draft.questions, ''] })}>
                  {t('insights.reports.addQuestion')}
                </Button>
              ) : null}
            </fieldset>
            <div className="insights-form-row">
              <SelectField label={t('insights.reports.frequency')} value={draft.frequency} options={(['daily', 'weekly', 'monthly'] as const).map((value) => ({ value, label: t(FREQUENCY_LABELS[value]) }))} onChange={(event) => setDraft({ ...draft, frequency: event.target.value as ReportFrequency })} />
              {draft.frequency === 'weekly' ? <SelectField label={t('insights.reports.weekday')} value={String(draft.weekday)} options={WEEKDAY_LABELS.map((key, index) => ({ value: String(index + 1), label: t(key) }))} onChange={(event) => setDraft({ ...draft, weekday: Number(event.target.value) })} /> : null}
              {draft.frequency === 'monthly' ? <SelectField label={t('insights.reports.monthDay')} value={String(draft.monthDay)} options={Array.from({ length: 28 }, (_, index) => ({ value: String(index + 1), label: String(index + 1) }))} onChange={(event) => setDraft({ ...draft, monthDay: Number(event.target.value) })} /> : null}
              <SelectField label={t('insights.reports.hour')} value={String(draft.hour)} options={Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: pad(hour) }))} onChange={(event) => setDraft({ ...draft, hour: Number(event.target.value) })} />
              <SelectField label={t('insights.reports.language')} value={draft.language} options={(['en', 'ar', 'hi'] as const).map((value) => ({ value, label: t(LANGUAGE_LABELS[value]) }))} onChange={(event) => setDraft({ ...draft, language: event.target.value as Draft['language'] })} />
            </div>
            <fieldset className="insights-fieldset">
              <legend>{t('insights.reports.channels')}</legend>
              {list.channels.map((channel) => (
                <CheckboxField key={channel} label={t(CHANNEL_LABELS[channel])} checked={draft.channels.includes(channel)} onChange={(event) => setDraft({ ...draft, channels: event.target.checked ? [...draft.channels, channel] : draft.channels.filter((item) => item !== channel) })} />
              ))}
              <p className="muted">{t('insights.reports.practiceHint')}</p>
              {problems.channels ? <p className="insights-error">{problems.channels}</p> : null}
            </fieldset>
            <fieldset className="insights-fieldset">
              <legend>{t('insights.reports.recipients')}</legend>
              {list.members.map((member) => (
                <CheckboxField key={member.id} label={member.name} checked={draft.recipients.includes(member.id)} onChange={(event) => setDraft({ ...draft, recipients: event.target.checked ? [...draft.recipients, member.id] : draft.recipients.filter((item) => item !== member.id) })} />
              ))}
              <p className="muted">{t('insights.reports.rightsHint')}</p>
              {problems.recipients ? <p className="insights-error">{problems.recipients}</p> : null}
            </fieldset>
            <div className="insights-form-row">
              <Button variant="primary" disabled={busy} onClick={() => void save()}>
                {busy ? t('insights.reports.saving') : t('insights.reports.save')}
              </Button>
              <Button variant="tertiary" onClick={() => setDraft(null)}>
                {t('insights.reports.cancel')}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
      {list.canManage ? (
        <Card title={t('insights.reports.listTitle')}>
          {list.items.length === 0 ? (
            <p className="muted">{t('insights.reports.none')}</p>
          ) : (
            <ul className="insights-report-list">
              {list.items.map((report) => (
                <li key={report.id}>
                  <div className="insights-report-head">
                    <strong>
                      <bdi>{report.name}</bdi>
                    </strong>
                    <StatusChip tone={report.status === 'active' ? 'success' : 'neutral'}>{report.status === 'active' ? t('insights.reports.active') : t('insights.reports.pausedStatus')}</StatusChip>
                  </div>
                  <p className="muted">
                    {schedule(report)} · {t(LANGUAGE_LABELS[report.language])} · {report.channels.map((channel) => t(CHANNEL_LABELS[channel])).join(', ')} · {t('insights.reports.recipientCount', { count: report.recipients.length })}
                  </p>
                  <ol className="insights-report-questions">
                    {report.questions.map((item, index) => (
                      <li key={index}>
                        <bdi>{item.question}</bdi>
                      </li>
                    ))}
                  </ol>
                  <div className="insights-form-row">
                    <Button size="sm" variant="primary" icon="submit" disabled={busy} onClick={() => void act(report, 'run')}>
                      {t('insights.reports.runNow')}
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(report, report.status === 'active' ? 'pause' : 'resume')}>
                      {report.status === 'active' ? t('insights.reports.pause') : t('insights.reports.resume')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      icon="edit"
                      onClick={() => setDraft({ id: report.id, name: report.name, questions: report.questions.map((item) => item.question), frequency: report.frequency, weekday: report.weekday ?? 1, monthDay: report.monthDay ?? 1, hour: report.hour, language: report.language, channels: report.channels, recipients: report.recipients.map((item) => item.id) })}
                    >
                      {t('insights.reports.edit')}
                    </Button>
                    <Button size="sm" variant="tertiary" icon="delete" onClick={() => setDeleting(report)}>
                      {t('insights.reports.delete')}
                    </Button>
                  </div>
                  {report.deliveries.length ? (
                    <details className="insights-sql">
                      <summary>{t('insights.reports.log', { count: report.deliveries.length })}</summary>
                      <table className="insights-table">
                        <thead>
                          <tr>
                            <th scope="col">{t('insights.reports.col.when')}</th>
                            <th scope="col">{t('insights.reports.col.recipient')}</th>
                            <th scope="col">{t('insights.reports.col.channel')}</th>
                            <th scope="col">{t('insights.reports.col.status')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.deliveries.map((item) => (
                            <tr key={item.id}>
                              <td>
                                <bdi dir="ltr">{item.at.slice(0, 16).replace('T', ' ')}</bdi>
                              </td>
                              <td>
                                <bdi>{item.recipient}</bdi>
                              </td>
                              <td>{t(CHANNEL_LABELS[item.channel])}</td>
                              <td>
                                <StatusChip tone={DELIVERY[item.status].tone}>{t(DELIVERY[item.status].label)}</StatusChip>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}
      <Card title={t('insights.reports.mineTitle')}>
        {list.mine.length === 0 ? (
          <p className="muted">{t('insights.reports.mineNone')}</p>
        ) : (
          list.mine.map((copy) => (
            <details key={copy.id} className="insights-copy">
              <summary>
                <bdi>{copy.name}</bdi> · <bdi dir="ltr">{copy.at.slice(0, 16).replace('T', ' ')}</bdi>
              </summary>
              {copy.sections.map((section, index) => (
                <section key={index} className="insights-copy-section">
                  <h3>
                    <bdi>{section.question}</bdi>
                  </h3>
                  <AnswerView answer={section.answer} language={copy.language} />
                </section>
              ))}
            </details>
          ))
        )}
      </Card>
      <ConfirmDialog open={deleting !== null} title={t('insights.reports.deleteTitle')} description={t('insights.reports.deleteText', { name: deleting?.name ?? '' })} confirmLabel={t('insights.reports.delete')} onConfirm={() => deleting && void remove(deleting)} onCancel={() => setDeleting(null)} />
    </div>
  );
}
