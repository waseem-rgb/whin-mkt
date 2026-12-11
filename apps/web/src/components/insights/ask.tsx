'use client';

import { BarChart, Button, Card, IconButton, LineChart, PageHeader, SelectField, StatusChip, TextField, type Tone, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { DashboardList } from '@/lib/analytics';
import type { AnswerBody, Conversation, ConversationSummary, Question, QuestionStatus, Working } from '@/lib/insights';
import { InsightsNav } from './insights-bits';
import { WhyButton } from './why';

const STATUS: Record<QuestionStatus, { tone: Tone; label: MessageKey }> = {
  answered: { tone: 'success', label: 'insights.ask.status.answered' },
  unknown: { tone: 'warning', label: 'insights.ask.status.unknown' },
  refused: { tone: 'error', label: 'insights.ask.status.refused' },
};

const EXAMPLES: MessageKey[] = ['insights.ask.example1', 'insights.ask.example2', 'insights.ask.example3'];

/**
 * M25-01: Ask your data. A question in plain English, Hindi or Arabic; the answer's words, figures,
 * chart and table come from the database (the AI only reads the question). Follow-ups in the same
 * conversation reuse the question before. The person's own history is on the side.
 */
export function AskPage(props: { conversations: ConversationSummary[]; first: Conversation | null; canPin: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [conversations, setConversations] = useState(props.conversations);
  const [current, setCurrent] = useState<Conversation | null>(props.first);
  const [question, setQuestion] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function reloadList() {
    const result = await api<{ items: ConversationSummary[] }>('/v1/insights/conversations');
    if (result.ok) setConversations(result.data.items);
  }

  async function ask(text: string) {
    if (!text.trim()) return;
    setBusy(true);
    setProblem(null);
    const result = await api<Question>('/v1/insights/ask', { method: 'POST', body: { question: text, ...(current ? { conversationId: current.id } : {}) } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem.fields[0]?.message ?? result.problem.message);
      return;
    }
    const asked = result.data;
    setCurrent((before) => (before && before.id === asked.conversationId ? { ...before, questions: [...before.questions, asked] } : { id: asked.conversationId, title: asked.question, questions: [asked] }));
    setQuestion('');
    await reloadList();
  }

  async function open(id: string) {
    const result = await api<Conversation>(`/v1/insights/conversations/${id}`);
    if (result.ok) setCurrent(result.data);
    else toast.show({ tone: 'error', message: result.problem.message });
  }

  async function remove(item: ConversationSummary) {
    const result = await api(`/v1/insights/conversations/${item.id}`, { method: 'DELETE' });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('insights.ask.deleted') });
    if (current?.id === item.id) setCurrent(null);
    await reloadList();
  }

  return (
    <div className="insights-page">
      <PageHeader title={t('insights.title')} subtitle={t('insights.ask.subtitle')} />
      <InsightsNav current="ask" />
      <div className="insights-ask">
        <aside className="insights-history" aria-label={t('insights.ask.history')}>
          <Card title={t('insights.ask.history')}>
            <Button variant="outline" icon="add" onClick={() => setCurrent(null)}>
              {t('insights.ask.new')}
            </Button>
            {conversations.length === 0 ? (
              <p className="muted">{t('insights.ask.noHistory')}</p>
            ) : (
              <ul className="insights-history-list">
                {conversations.map((item) => (
                  <li key={item.id} aria-current={current?.id === item.id ? 'true' : undefined}>
                    <button type="button" className="insights-history-open" onClick={() => void open(item.id)}>
                      <bdi>{item.title}</bdi>
                      <span className="muted">{t('insights.ask.questions', { count: item.questions })}</span>
                    </button>
                    <IconButton icon="delete" label={t('insights.ask.delete', { title: item.title })} onClick={() => void remove(item)} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </aside>
        <section className="insights-thread">
          {current && current.questions.length ? (
            current.questions.map((item) => <AnswerCard key={item.id} item={item} canPin={props.canPin} />)
          ) : (
            <Card>
              <p className="muted">{t('insights.ask.empty')}</p>
              <div className="insights-examples">
                <span>{t('insights.ask.examples')}</span>
                {EXAMPLES.map((key) => (
                  <Button key={key} variant="outline" size="sm" disabled={busy} onClick={() => void ask(t(key))}>
                    {t(key)}
                  </Button>
                ))}
              </div>
            </Card>
          )}
          <form
            className="insights-ask-form"
            onSubmit={(event) => {
              event.preventDefault();
              void ask(question);
            }}
          >
            <TextField label={t('insights.ask.question')} placeholder={t('insights.ask.placeholder')} value={question} maxLength={500} error={problem ?? undefined} dir="auto" onChange={(event) => setQuestion(event.target.value)} />
            <Button type="submit" variant="primary" icon="ai" disabled={busy || !question.trim()}>
              {busy ? t('insights.ask.asking') : t('insights.ask.send')}
            </Button>
          </form>
        </section>
      </div>
    </div>
  );
}

/** One question and its answer, with Save to dashboard for answered metric questions. */
export function AnswerCard(props: { item: Question; canPin: boolean }) {
  const { t } = useI18n();
  const { item } = props;
  const status = STATUS[item.status];
  return (
    <Card>
      <p className="insights-question">
        <span className="muted">{t('insights.ask.you')}</span> <bdi>{item.question}</bdi>
      </p>
      <StatusChip tone={status.tone}>{t(status.label)}</StatusChip>
      <AnswerView answer={item.answer} language={item.language} />
      {item.working ? <ReadingChip working={item.working} language={item.language} /> : null}
      {item.status === 'answered' ? <p className="muted insights-ai-note">{t('insights.ask.aiNote')}</p> : null}
      {item.working ? <WorkingView working={item.working} /> : null}
      {item.status === 'answered' && item.kind === 'plan' && item.plan ? <WhyButton plan={item.plan} /> : null}
      {props.canPin && item.status === 'answered' && item.kind === 'plan' ? <PinToDashboard questionId={item.id} /> : null}
    </Card>
  );
}

/** Save to dashboard: pick one of my dashboards; the question becomes a widget there. */
function PinToDashboard(props: { questionId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [dashboards, setDashboards] = useState<{ id: string; name: string }[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);

  async function openPicker() {
    const result = await api<DashboardList>('/v1/analytics/dashboards');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    const mine = result.data.items.filter((item) => item.canEdit).map((item) => ({ id: item.id, name: item.name }));
    setDashboards(mine);
    setChosen(mine[0]?.id ?? '');
  }

  async function pin() {
    setBusy(true);
    const result = await api<{ dashboardName: string }>(`/v1/insights/questions/${props.questionId}/pin`, { method: 'POST', body: { dashboardId: chosen } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('insights.pin.saved', { name: result.data.dashboardName }) });
    setDashboards(null);
  }

  if (dashboards === null) {
    return (
      <div className="insights-pin">
        <Button variant="outline" size="sm" icon="add" onClick={() => void openPicker()}>
          {t('insights.pin.open')}
        </Button>
      </div>
    );
  }
  if (!dashboards.length) {
    return (
      <p className="muted insights-pin">
        {t('insights.pin.none')} <Link href="/analytics/dashboards">{t('insights.pin.make')}</Link>
      </p>
    );
  }
  return (
    <div className="insights-pin">
      <SelectField label={t('insights.pin.dashboard')} value={chosen} options={dashboards.map((item) => ({ value: item.id, label: item.name }))} onChange={(event) => setChosen(event.target.value)} />
      <Button variant="primary" size="sm" disabled={busy || !chosen} onClick={() => void pin()}>
        {t('insights.pin.save')}
      </Button>
      <Button variant="tertiary" size="sm" onClick={() => setDashboards(null)}>
        {t('insights.pin.cancel')}
      </Button>
    </div>
  );
}

/** The answer: words, figures, a chart (its table is read by screen readers) and every value in a table. */
export function AnswerView(props: { answer: AnswerBody; language: string }) {
  const { t } = useI18n();
  const { answer } = props;
  return (
    <div className="insights-answer" lang={props.language} dir={props.language === 'ar' ? 'rtl' : 'ltr'}>
      <p>{answer.text}</p>
      {answer.figures.length ? (
        <dl className="insights-figures">
          {answer.figures.map((figure) => (
            <div key={figure.label}>
              <dt>{figure.label}</dt>
              <dd>
                <strong>{figure.valueText}</strong>
                {figure.previousText !== null ? <span className="muted"> {t('insights.ask.before', { value: figure.previousText })}</span> : null}
                {figure.change ? <span className={figure.direction === 'down' ? 'insights-down' : 'insights-up'}> {figure.change}</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {answer.chart ? answer.chart.type === 'line' ? <LineChart {...answer.chart} /> : <BarChart {...answer.chart} /> : null}
      {answer.table ? (
        <div className="insights-table-wrap">
          <table className="insights-table">
            <caption className="sr-only">{t('insights.ask.table')}</caption>
            <thead>
              <tr>
                {answer.table.columns.map((column) => (
                  <th key={column.key} scope="col" className={column.numeric ? 'num' : undefined}>
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {answer.table.rows.map((row, index) => (
                <tr key={index}>
                  {answer.table!.columns.map((column) => (
                    <td key={column.key} className={column.numeric ? 'num' : undefined}>
                      <bdi>{row[column.key]}</bdi>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Fix round 1: how the AI read the question (the plan in words, or for AI-written SQL its own
 * explanation) is an AI suggestion, so it carries the AI chip with the AI's confidence and why.
 */
export function ReadingChip(props: { working: Working; language: string }) {
  const { t } = useI18n();
  const { working } = props;
  const text = working.kind === 'sql' ? working.explanation : working.reading;
  if (!text) return null;
  const confidence = typeof working.confidence === 'number' && working.confidence >= 0 && working.confidence <= 1 ? working.confidence : null;
  const reasons = [t(working.kind === 'sql' ? 'insights.ask.reading.sqlReason' : 'insights.ask.reading.planReason')];
  return (
    <AiChip
      className="insights-reading"
      title={t('insights.ask.reading.title')}
      confidence={confidence}
      reasons={reasons}
      labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why') }}
    >
      <p lang={props.language} dir={props.language === 'ar' ? 'rtl' : 'ltr'}>
        {text}
      </p>
    </AiChip>
  );
}

/** Show working: the plan, the SQL that ran, what it read, and the safety limits. */
export function WorkingView(props: { working: Working }) {
  const { t } = useI18n();
  const { working } = props;
  return (
    <details className="insights-sql">
      <summary>{t('insights.ask.working')}</summary>
      <dl className="insights-facts">
        {working.range ? (
          <>
            <dt>{t('insights.ask.working.period')}</dt>
            <dd>
              <bdi dir="ltr">{working.range.from + ' – ' + working.range.to}</bdi>
            </dd>
          </>
        ) : null}
        {working.plan ? (
          <>
            <dt>{t('insights.ask.working.plan')}</dt>
            <dd>
              <code dir="ltr">{JSON.stringify(working.plan)}</code>
            </dd>
          </>
        ) : null}
        {working.reason ? (
          <>
            <dt>{t('insights.ask.working.reason')}</dt>
            <dd>
              <code dir="ltr">{working.reason}</code>
            </dd>
          </>
        ) : null}
        {working.views ? (
          <>
            <dt>{t('insights.ask.working.views')}</dt>
            <dd>
              <bdi dir="ltr">{working.views.join(', ')}</bdi>
            </dd>
          </>
        ) : null}
        <dt>{t('insights.ask.working.runAs')}</dt>
        <dd>
          <code dir="ltr">{working.role}</code> {t('insights.ask.working.safety', { timeout: working.timeoutMs, rows: working.rowLimit, cost: working.costLimit })}
        </dd>
        {working.ms !== undefined ? (
          <>
            <dt />
            <dd>{t('insights.ask.working.time', { ms: working.ms, rows: working.rows ?? 0 })}</dd>
          </>
        ) : null}
      </dl>
      <p>{t('insights.ask.working.sql')}</p>
      <pre dir="ltr">
        <code>{working.sql}</code>
      </pre>
    </details>
  );
}
