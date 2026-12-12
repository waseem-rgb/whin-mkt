'use client';

import { AssessmentView } from '@/components/experiments/assessment-view';
import { BanditSteps } from '@/components/experiments/bandit-steps';
import { TestIdeasButton } from '@/components/experiments/test-ideas';
import { METHODS, type Method, type TestIdea } from '@/lib/experiments';
import { Button, Card, CheckboxField, ConfirmDialog, DateField, EmptyState, ErrorState, FactList, Modal, SelectField, SideSheet, Skeleton, StatusChip, TextAreaField, TextField, TimeField, useToast } from '@whinora/whin-ui';
import { VariantResults } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { Translate } from '@/i18n/translate';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import {
  AB_CHANNELS,
  AB_FALLBACKS,
  AB_METRICS,
  AB_TONE,
  AB_VARIABLES,
  AB_DELIVERIES,
  type AbChannel,
  type AbDelivery,
  type AbFallback,
  type AbMetric,
  type AbTest,
  type AbTestsPage,
  type AbVariable,
  type AbVariant,
  abStatusKey,
  activityTypeKey,
  LETTERS,
  NO_OPEN_CHANNELS,
  SUBJECT_CHANNELS,
} from '@/lib/campaigns';
import { channelKey } from '@/lib/plans';
import { localTimeText } from './campaign-activities';

const tenths = (value: string) => (/^\d{1,3}(\.\d)?$/.test(value.trim()) ? Math.round(Number(value.trim()) * 10) : null);
const percent = (t: number) => (t % 10 ? `${Math.floor(t / 10)}.${t % 10}` : String(t / 10));
/** Even shares in tenths that total exactly 100 (the last one takes the rest). */
export function evenShares(count: number): string[] {
  const each = Math.floor(1000 / count);
  return Array.from({ length: count }, (_, i) => percent(i === count - 1 ? 1000 - each * (count - 1) : each));
}
/** The shares' total in tenths, or null when one is not a valid percentage. */
export function shareTotal(shares: string[]): number | null {
  let total = 0;
  for (const share of shares) {
    const t = tenths(share);
    if (t === null) return null;
    total += t;
  }
  return total;
}

/** A field problem on one variant (variants.<index>.<field>). */
function variantError(errors: Record<string, string>, index: number, field: string): string | undefined {
  return errors[['variants', index, field].join('.')];
}

/** The field a test varies, per variable. */
const TESTED: Record<AbVariable, 'subject' | 'content' | 'offer' | 'sendAt'> = { subject: 'subject', content: 'content', offer: 'offer', send_time: 'sendAt', /* M27-02: both, per cell */ multivariate: 'subject' };
/** M27-02: the variable's label (multivariate has its own words). */
const variableKey = (v: AbVariable) => (v === 'multivariate' ? 'experiments.ab.variable.multivariate' : (`campaigns.ab.variable.${v === 'send_time' ? 'sendTime' : v}` as const));
/** M27-02: the cells of a multivariate test, every subject with every content, split evenly. */
export function gridOf(subjects: string[], contents: string[]): { share: string; subject: string; content: string }[] {
  const cells = subjects.flatMap((subject) => contents.map((content) => ({ subject, content })));
  const shares = evenShares(cells.length);
  return cells.map((cell, index) => ({ ...cell, share: shares[index]! }));
}

/** What a variant says, for its row: the tested thing. */
function variantTitle(t: Translate, test: AbTest, v: AbVariant): string {
  if (test.variable === 'send_time') return v.sendAt ? localTimeText(t, v.sendAt) : '–';
  if (test.variable === 'multivariate') return `${v.subject} · ${v.content.slice(0, 40)}${v.content.length > 40 ? '…' : ''}`;
  return (test.variable === 'subject' ? v.subject : test.variable === 'offer' ? v.offer : v.content) || '–';
}

/** The plain-words significance note. */
export function significanceNote(t: Translate, test: AbTest, grouping: Grouping): string {
  const a = test.analysis;
  if (a.kind === 'no_data') return t('campaigns.ab.note.noData');
  if (a.kind === 'winner') return t('campaigns.ab.note.winner', { label: a.leader });
  if (a.leader && a.needMore !== null) return t('campaigns.ab.note.tooEarly', { label: a.leader, n: formatNumber(a.needMore, grouping) });
  return t('campaigns.ab.note.level');
}

/** "z-test, p = 0.0029" — the test used and its p-value, for whoever wants the detail. */
function testDetail(t: Translate, test: AbTest): string | null {
  const a = test.analysis;
  if (a.kind === 'no_data' || a.p === null) return null;
  const p = a.p < 0.0001 ? '< 0.0001' : a.p.toFixed(4);
  if (a.test === 'z') return t('campaigns.ab.detail.z', { p });
  const overall = a.overallP === null ? '–' : a.overallP < 0.0001 ? '< 0.0001' : a.overallP.toFixed(4);
  return t('campaigns.ab.detail.chi', { p, overall });
}

/** M04-05: the A/B tests tab — tests, their variants and results (mock until M06/M07), the winner and the recorded send to the rest. */
export function CampaignAbTests(props: { campaignId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [page, setPage] = useState<AbTestsPage | null | 'error'>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<AbTest | 'new' | null>(null);
  // M27-06: "Use this idea" opens a new Draft filled from the idea (the person saves and starts it).
  const [idea, setIdea] = useState<TestIdea | null>(null);
  const [entering, setEntering] = useState<AbTest | null>(null);
  const [picking, setPicking] = useState<AbTest | null>(null);
  const [cancelling, setCancelling] = useState<AbTest | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<AbTestsPage>(`/v1/campaigns/${props.campaignId}/ab-tests`).then((result) => setPage(result.ok ? result.data : 'error'));
  }, [props.campaignId, reload]);

  if (page === null) return <Skeleton lines={4} />;
  if (page === 'error') return <ErrorState title={t('campaigns.loadFailed')} />;
  const grouping = page.numberFormat as Grouping;

  function done(message: string, reapproval?: boolean) {
    toast.show({ tone: 'success', message: reapproval ? `${message} ${t('campaigns.ab.toast.reapproval')}` : message });
    setEditing(null);
    setEntering(null);
    setPicking(null);
    setCancelling(null);
    setReload((n) => n + 1);
    router.refresh();
  }

  async function post(test: AbTest, path: string, body: unknown, message: string) {
    setBusy(true);
    const result = await api<AbTest>(`/v1/campaigns/${page !== null && page !== 'error' ? page.campaign.id : ''}/ab-tests/${test.id}/${path}`, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('campaigns.loadFailed') });
      return;
    }
    done(message);
  }

  return (
    <Card
      title={t('campaigns.tab.abTests')}
      actions={
        page.can.create ? (
          <Button variant="primary" icon="add" onClick={() => { setIdea(null); setEditing('new'); }}>
            {t('campaigns.ab.add')}
          </Button>
        ) : undefined
      }
    >
      <p className="campaign-banner campaign-banner-info">{t('campaigns.ab.mockBanner')}</p>
      {page.can.create && (
        <TestIdeasButton
          campaignId={page.campaign.id}
          canUse={(i) => i.kind !== 'journey' && i.kind !== 'page'}
          onUse={(i) => {
            setIdea(i);
            setEditing('new');
          }}
        />
      )}
      {page.items.length === 0 ? (
        <EmptyState icon="empty" title={t('campaigns.abTests.emptyTitle')} text={t('campaigns.abTests.emptyText')} />
      ) : (
        <div className="ab-list">
          {page.items.map((test) => (
            <AbTestCard
              key={test.id}
              test={test}
              page={page}
              grouping={grouping}
              busy={busy}
              onEdit={() => setEditing(test)}
              onResults={() => setEntering(test)}
              onPick={() => setPicking(test)}
              onCancel={() => setCancelling(test)}
              onMove={(action) => void post(test, 'status', { action }, t(action === 'schedule' ? 'campaigns.ab.toast.scheduled' : 'campaigns.ab.toast.unscheduled'))}
              onMock={() => void post(test, 'results', { source: 'mock' }, t('campaigns.ab.toast.results'))}
            />
          ))}
        </div>
      )}
      {editing !== null && <AbTestSheet key={editing === 'new' ? `new-${idea?.hypothesis ?? ''}` : editing.id} page={page} test={editing === 'new' ? null : editing} idea={editing === 'new' ? idea : null} onClose={() => setEditing(null)} onSaved={(saved, created) => done(t(created ? 'campaigns.ab.toast.added' : 'campaigns.ab.toast.updated'), saved.reapproval)} />}
      {entering && <ResultsDialog page={page} test={entering} onClose={() => setEntering(null)} onSaved={() => done(t('campaigns.ab.toast.results'))} />}
      {picking && <PickDialog page={page} test={picking} grouping={grouping} onClose={() => setPicking(null)} onSaved={() => done(t('campaigns.ab.toast.picked'))} />}
      <ConfirmDialog
        open={cancelling !== null}
        onCancel={() => setCancelling(null)}
        onConfirm={() => cancelling && void post(cancelling, 'status', { action: 'cancel' }, t('campaigns.ab.toast.cancelled'))}
        busy={busy}
        title={t('campaigns.ab.cancelTitle')}
        description={t('campaigns.ab.cancelText')}
        confirmLabel={t('campaigns.ab.cancelTest')}
      />
    </Card>
  );
}

function AbTestCard(props: {
  test: AbTest;
  page: AbTestsPage;
  grouping: Grouping;
  busy: boolean;
  onEdit: () => void;
  onResults: () => void;
  onPick: () => void;
  onCancel: () => void;
  onMove: (action: 'schedule' | 'unschedule') => void;
  onMock: () => void;
}) {
  const { t } = useI18n();
  const { test, grouping } = props;
  const number = (n: number) => formatNumber(n, grouping);
  const live = test.status === 'running' || test.status === 'needs_decision';
  const leader = test.analysis.kind === 'winner' || test.analysis.kind === 'too_early' ? test.analysis.leader : null;
  const detail = testDetail(t, test);
  const rows = test.variants.map((v) => {
    const r = v.result;
    const figures = r
      ? [
          t('campaigns.ab.fig.sent', { n: number(r.sent) }),
          ...(r.opens !== null ? [t('campaigns.ab.fig.opened', { n: number(r.opens) })] : []),
          t('campaigns.ab.fig.clicked', { n: number(r.clicks) }),
          t('campaigns.ab.fig.ordered', { n: number(r.orders) }),
          // M27-01: a real test's own messages: unsubscribes, and who the checks held back or is still waiting.
          ...(r.measured && r.unsubscribes ? [t('experiments.ab.fig.unsubscribed', { n: number(r.unsubscribes) })] : []),
          ...(r.measured && r.skipped ? [t('experiments.ab.fig.skipped', { n: number(r.skipped) })] : []),
          ...(r.measured && r.queued ? [t('experiments.ab.fig.waiting', { n: number(r.queued) })] : []),
          ...(r.measured && r.failed ? [t('experiments.ab.fig.failed', { n: number(r.failed) })] : []),
        ].join(' · ')
      : v.plannedSize !== null
        ? t('campaigns.ab.fig.planned', { n: number(v.plannedSize), share: v.share })
        : t('campaigns.ab.fig.share', { share: v.share });
    return {
      id: v.label,
      letter: v.label,
      title: <bdi>{variantTitle(t, test, v)}</bdi>,
      rate: r?.rate ? Number(r.rate) : null,
      rateText: r?.rate ? t(`campaigns.ab.rate.${test.metric}` as const, { rate: r.rate }) : t('campaigns.ab.rate.none'),
      detail: figures,
      mark: test.winner?.label === v.label ? ('winner' as const) : live && leader === v.label ? ('leader' as const) : null,
    };
  });
  const reason = test.winner?.reason === 'early' ? t('experiments.ab.reasonEarly') : test.winner?.reason === 'bandit' ? t('experiments.bandit.reason') : test.winner ? t(`campaigns.ab.reason.${test.winner.reason === 'fallback_best' ? 'fallbackBest' : test.winner.reason === 'fallback_keep_a' ? 'fallbackKeepA' : test.winner.reason}` as const, { name: test.winner.by ?? '' }) : null;

  return (
    <section className="ab-test" aria-labelledby={`ab-${test.id}`}>
      <div className="ab-test-head">
        <h3 id={`ab-${test.id}`} className="h3">
          <bdi>{test.name}</bdi>
        </h3>
        <StatusChip tone={AB_TONE[test.status]}>{t(abStatusKey(test.status))}</StatusChip>
        <StatusChip tone={test.delivery === 'real' ? 'info' : 'neutral'} icon={test.delivery === 'real' ? 'mail' : 'info'}>
          {t(test.delivery === 'real' ? 'experiments.ab.chip.real' : 'experiments.ab.chip.practice')}
        </StatusChip>
        {test.results && <StatusChip tone="neutral" icon="info">{t(test.results.source === 'measured' ? 'experiments.ab.source.measured' : test.results.source === 'hand' ? 'campaigns.ab.source.hand' : 'campaigns.ab.source.mock')}</StatusChip>}
      </div>
      <FactList
        className="ab-facts"
        facts={[
          { id: 'variable', label: t('campaigns.ab.field.variable'), value: t(variableKey(test.variable)) },
          { id: 'channel', label: t('campaigns.ab.field.channel'), value: t(channelKey(test.channel)) },
          { id: 'activity', label: t('campaigns.ab.field.activity'), value: test.activity ? <bdi>{test.activity.name}</bdi> : t('campaigns.none') },
          { id: 'metric', label: t('campaigns.ab.field.metric'), value: t(`campaigns.ab.metric.${test.metric}` as const) },
          {
            id: 'group',
            label: t('campaigns.ab.field.testGroup'),
            value: test.groups ? t('campaigns.ab.groupSized', { percent: test.testPercent, n: number(test.groups.test), rest: number(test.groups.rest) }) : t('campaigns.ab.group', { percent: test.testPercent }),
          },
          { id: 'split', label: t('campaigns.ab.field.split'), value: test.variants.map((v) => `${v.label} ${v.share} %`).join(' · ') },
          { id: 'start', label: t('campaigns.ab.field.starts'), value: localTimeText(t, test.startsAt) },
          { id: 'wait', label: t('campaigns.ab.field.wait'), value: t('campaigns.ab.waitUntil', { hours: String(test.waitHours), at: localTimeText(t, test.decideAt) }) },
          { id: 'fallback', label: t('campaigns.ab.field.fallback'), value: t(`campaigns.ab.fallback.${test.fallback === 'ask_person' ? 'askPerson' : test.fallback === 'pick_best' ? 'pickBest' : 'keepA'}` as const) },
          // M27-03: how the test is judged.
          { id: 'method', label: t('experiments.field.method'), value: test.bandit ? t('experiments.bandit.mode') : test.plannedPerVariant ? `${t(`experiments.method.${test.method}` as const)} · ${t('experiments.ab.planned', { n: number(test.plannedPerVariant) })}` : t(`experiments.method.${test.method}` as const) },
        ]}
      />
      {test.variable !== 'content' && test.variants[0] && (
        <p className="campaign-muted ab-shared">
          {t('campaigns.ab.sharedMessage')}: <bdi>{test.variants[0].content}</bdi>
        </p>
      )}
      <VariantResults label={t('campaigns.ab.resultsLabel', { name: test.name })} rows={rows} winnerText={t('campaigns.ab.winner')} leaderText={t('campaigns.ab.ahead')} />
      {test.factors && (
        <table className="experiments-table">
          <caption className="campaign-muted">{t('experiments.ab.factors')}</caption>
          <tbody>
            {(['subject', 'content'] as const).map((factor) =>
              test.factors![factor].map((level, index) => (
                <tr key={`${factor}-${index}`}>
                  <th scope="row">
                    {t(factor === 'subject' ? 'experiments.ab.factorSubject' : 'experiments.ab.factorContent')} · <bdi>{level.value.slice(0, 60)}</bdi>
                  </th>
                  <td className="experiments-number">{`${number(level.x)} / ${number(level.n)}`}</td>
                  <td className="experiments-number">{level.rate === null ? '–' : `${(Math.round(level.rate * 1000) / 10).toFixed(1)}%`}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
      {test.status !== 'draft' && test.status !== 'scheduled' && test.status !== 'cancelled' && (
        <p className={test.analysis.kind === 'winner' ? 'campaign-banner campaign-banner-info ab-note' : 'campaign-banner ab-note'} role="status">
          <strong>{significanceNote(t, test, grouping)}</strong>
          {detail && <span className="campaign-muted ab-detail">{detail}</span>}
        </p>
      )}
      {test.assessment && test.status !== 'draft' && test.status !== 'scheduled' && test.status !== 'cancelled' && <AssessmentView assessment={test.assessment} bandit={test.bandit} />}
      {test.banditSteps && <BanditSteps steps={test.banditSteps} labels={test.variants.map((v) => v.label)} />}
      {test.guardrail && test.status === 'needs_decision' && <p className="campaign-banner">{t('experiments.ab.guardrailStopped')}</p>}
      {test.status === 'needs_decision' && (
        <p className="campaign-banner">
          {t('campaigns.ab.needsDecision')}
          {test.inboxRequestId && (
            <>
              {' '}
              <Link href={`/inbox/${test.inboxRequestId}`}>{t('campaigns.approval.openInbox')}</Link>
            </>
          )}
        </p>
      )}
      {test.waitsForCampaign && <p className="campaign-banner">{t('campaigns.ab.waitsForCampaign')}</p>}
      {test.winner && (
        <div className="ab-winner">
          <p className="ab-winner-line">
            <strong>{t('campaigns.ab.winnerIs', { label: test.winner.label })}</strong> {reason}
          </p>
          {test.restStep && !test.restStep.recorded && (
            <p className="campaign-muted">
              <StatusChip tone="info" icon="mail">{t('experiments.ab.restRealChip')}</StatusChip>{' '}
              {t('experiments.ab.restReal', {
                label: test.winner.label,
                n: number(test.restStep.count ?? 0),
                at: localTimeText(t, test.restStep.at),
                sent: number(test.restStep.progress?.sent ?? 0),
                queued: number(test.restStep.progress?.queued ?? 0),
                skipped: number((test.restStep.progress?.skipped ?? 0) + (test.restStep.progress?.failed ?? 0)),
              })}
            </p>
          )}
          {test.restStep?.recorded && (
            <p className="campaign-muted">
              <StatusChip tone="neutral" icon="clock">{t('campaigns.ab.recorded')}</StatusChip>{' '}
              {t(test.activity ? 'campaigns.ab.restOnActivity' : 'campaigns.ab.rest', { label: test.winner.label, n: number(test.restStep.count ?? 0), at: localTimeText(t, test.restStep.at), activity: test.activity?.name ?? '' })}
            </p>
          )}
        </div>
      )}
      <div className="campaign-actions ab-actions">
        {test.can.edit && (
          <Button icon="edit" onClick={props.onEdit}>
            {t('campaigns.ab.edit')}
          </Button>
        )}
        {!test.can.edit && (
          <Button icon="view" onClick={props.onEdit}>
            {t('campaigns.ab.view')}
          </Button>
        )}
        {test.can.schedule && (
          <Button variant="primary" icon="calendar" disabled={props.busy} onClick={() => props.onMove('schedule')}>
            {t('campaigns.ab.schedule')}
          </Button>
        )}
        {test.can.unschedule && (
          <Button disabled={props.busy} onClick={() => props.onMove('unschedule')}>
            {t('campaigns.ab.unschedule')}
          </Button>
        )}
        {test.can.results && (
          <>
            <Button onClick={props.onResults}>{t('campaigns.ab.enterResults')}</Button>
            <Button variant="tertiary" icon="refresh" disabled={props.busy} onClick={props.onMock}>
              {t('campaigns.ab.useMock')}
            </Button>
          </>
        )}
        {test.can.pick && (
          <Button variant="primary" icon="check" onClick={props.onPick}>
            {t('campaigns.ab.pickNow')}
          </Button>
        )}
        {test.can.cancel && (
          <Button variant="tertiary" icon="cancel" onClick={props.onCancel}>
            {t('campaigns.ab.cancelTest')}
          </Button>
        )}
      </div>
    </section>
  );
}

type VariantDraft = { share: string; value: string; date: string; time: string };
type Draft = {
  name: string;
  variable: AbVariable;
  channel: AbChannel;
  activityId: string;
  metric: AbMetric;
  testPercent: string;
  waitHours: string;
  fallback: AbFallback;
  delivery: AbDelivery;
  method: Method;
  planned: string;
  /** M27-04 */
  bandit: boolean;
  /** M27-02: a multivariate test's subjects and contents (the cells are every combination). */
  mvSubjects: string[];
  mvContents: string[];
  startDate: string;
  startTime: string;
  subject: string;
  content: string;
  offer: string;
  variants: VariantDraft[];
};

function draftOf(test: AbTest | null, page: AbTestsPage): Draft {
  if (test) {
    const key = TESTED[test.variable];
    const first = test.variants[0]!;
    return {
      name: test.name,
      variable: test.variable,
      channel: test.channel,
      activityId: test.activity?.id ?? '',
      metric: test.metric,
      testPercent: test.testPercent,
      waitHours: String(test.waitHours),
      fallback: test.fallback,
      delivery: test.delivery,
      method: test.method,
      planned: test.plannedPerVariant ? String(test.plannedPerVariant) : '',
      bandit: test.bandit,
      mvSubjects: test.variable === 'multivariate' ? [...new Set(test.variants.map((v) => v.subject))] : ['', ''],
      mvContents: test.variable === 'multivariate' ? [...new Set(test.variants.map((v) => v.content))] : ['', ''],
      startDate: test.startsAt.slice(0, 10),
      startTime: test.startsAt.slice(11, 16),
      subject: first.subject,
      content: first.content,
      offer: first.offer,
      variants: test.variants.map((v) => ({ share: v.share, value: key === 'sendAt' ? '' : v[key], date: v.sendAt?.slice(0, 10) ?? '', time: v.sendAt?.slice(11, 16) ?? '' })),
    };
  }
  const channel = (AB_CHANNELS.find((c) => page.campaign.channels.includes(c)) ?? 'email') as AbChannel;
  // The first day the test can still go out: the campaign's start, or tomorrow once it has started.
  const tomorrow = new Date(Date.parse(`${page.today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const first = page.campaign.startsOn && page.campaign.startsOn > page.today ? page.campaign.startsOn : tomorrow;
  const day = page.campaign.endsOn && first > page.campaign.endsOn ? page.today : first;
  return {
    name: '',
    variable: SUBJECT_CHANNELS.includes(channel) ? 'subject' : 'content',
    channel,
    activityId: '',
    metric: NO_OPEN_CHANNELS.includes(channel) ? 'click' : 'open',
    testPercent: '20',
    waitHours: '4',
    fallback: 'ask_person',
    // M27-01: new tests send for real (push only in practice).
    delivery: channel === 'push' ? 'practice' : 'real',
    method: 'fixed',
    planned: '',
    bandit: false,
    mvSubjects: ['', ''],
    mvContents: ['', ''],
    startDate: day,
    startTime: '11:00',
    subject: '',
    content: '',
    offer: '',
    variants: evenShares(2).map((share) => ({ share, value: '', date: day, time: '11:00' })),
  };
}

/** M27-06: a new Draft filled from a test idea: what to test, the channel, the metric and the versions. */
function withIdea(draft: Draft, idea: TestIdea | null, page: AbTestsPage): Draft {
  if (!idea || idea.kind === 'journey' || idea.kind === 'page') return draft;
  const variable = idea.kind as AbVariable;
  const channel = idea.channel && page.campaign.channels.includes(idea.channel) && (AB_CHANNELS as readonly string[]).includes(idea.channel) ? (idea.channel as AbChannel) : draft.channel;
  const values = idea.variants.slice(0, 4);
  const times = values.map((value) => (/^\d{2}:\d{2}$/.test(value) ? value : ''));
  return {
    ...draft,
    name: idea.hypothesis.slice(0, 120),
    variable,
    channel,
    metric: idea.metric === 'open' && NO_OPEN_CHANNELS.includes(channel) ? 'click' : idea.metric,
    variants:
      variable === 'multivariate'
        ? draft.variants
        : evenShares(Math.max(2, values.length)).map((share, index) => ({ share, value: variable === 'send_time' ? '' : (values[index] ?? ''), date: draft.startDate, time: variable === 'send_time' ? times[index] || '11:00' : '11:00' })),
  };
}

/** The request body: the shared parts on every variant, the tested part per variant (one variable per test). */
function bodyOf(d: Draft) {
  const key = TESTED[d.variable];
  const subjects = SUBJECT_CHANNELS.includes(d.channel);
  return {
    name: d.name,
    variable: d.variable,
    channel: d.channel,
    activityId: d.activityId || null,
    metric: d.metric,
    testPercent: d.testPercent.trim(),
    waitHours: /^\d{1,3}$/.test(d.waitHours.trim()) ? Number(d.waitHours.trim()) : -1,
    fallback: d.fallback,
    delivery: d.delivery,
    method: d.method,
    bandit: d.bandit && d.delivery === 'real',
    plannedPerVariant: d.method !== 'fixed' || d.planned.trim() === '' ? null : /^\d{1,8}$/.test(d.planned.trim()) ? Number(d.planned.trim()) : -1,
    startsAt: d.variable === 'send_time' || (d.activityId && !d.startDate) ? null : `${d.startDate}T${d.startTime}`,
    variants:
      d.variable === 'multivariate'
        ? gridOf(d.mvSubjects, d.mvContents).map((cell) => ({ ...cell, offer: '', sendAt: null }))
        : d.variants.map((v) => ({
      share: v.share.trim(),
      subject: subjects ? (key === 'subject' ? v.value : d.subject) : '',
      content: key === 'content' ? v.value : d.content,
      offer: key === 'offer' ? v.value : '',
      sendAt: key === 'sendAt' ? `${v.date}T${v.time}` : null,
    })),
  };
}

type Details = { quietHours?: { label: string | null; message: string }[]; contentChecks?: { label: string; code: string; term: string }[] };

function AbTestSheet(props: { page: AbTestsPage; test: AbTest | null; idea?: TestIdea | null; onClose: () => void; onSaved: (test: AbTest, created: boolean) => void }) {
  const { t } = useI18n();
  const { page, test } = props;
  const readOnly = test !== null && !test.can.edit;
  const [draft, setDraft] = useState<Draft>(() => withIdea(draftOf(test, page), props.idea ?? null, page));
  const [problem, setProblem] = useState<(ApiProblem & { details?: Details }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const errors = fieldErrors(problem);
  const set = (change: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...change }));
    setDirty(true);
  };
  const setVariant = (index: number, change: Partial<VariantDraft>) => set({ variants: draft.variants.map((v, i) => (i === index ? { ...v, ...change } : v)) });
  const key = TESTED[draft.variable];
  const subjects = SUBJECT_CHANNELS.includes(draft.channel);
  const channels = AB_CHANNELS.filter((c) => page.campaign.channels.includes(c) || c === draft.channel);
  const activities = page.activities.filter((a) => a.type === draft.channel);
  const total = shareTotal(draft.variants.map((v) => v.share));
  // A field error on a variant's shared part shows on the shared field.
  const sharedError = (field: 'subject' | 'content' | 'offer') => Object.entries(errors).find(([name]) => new RegExp(`^variants\\.\\d+\\.${field}$`).test(name))?.[1];

  function changeChannel(channel: AbChannel) {
    set({
      channel,
      activityId: '',
      metric: NO_OPEN_CHANNELS.includes(channel) && draft.metric === 'open' ? 'click' : draft.metric,
      variable: !SUBJECT_CHANNELS.includes(channel) && draft.variable === 'subject' ? 'content' : draft.variable,
      delivery: channel === 'push' ? 'practice' : draft.delivery,
    });
  }

  async function save() {
    setBusy(true);
    const body = bodyOf(draft);
    const result = test ? await api<AbTest>(`/v1/campaigns/${page.campaign.id}/ab-tests/${test.id}`, { method: 'PATCH', body }) : await api<AbTest>(`/v1/campaigns/${page.campaign.id}/ab-tests`, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem as ApiProblem & { details?: Details });
      return;
    }
    props.onSaved(result.data, test === null);
  }

  const details = problem?.details;
  const variableLabel = (v: AbVariable) => t(variableKey(v));
  const multivariate = draft.variable === 'multivariate';

  return (
    <SideSheet
      open
      size="lg"
      dirty={dirty && !readOnly}
      onClose={props.onClose}
      title={test ? test.name : t('campaigns.ab.add')}
      description={t('campaigns.ab.sheetHelp', { tz: page.timeZone })}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{readOnly ? t('campaigns.bulk.close') : t('campaigns.activity.cancel')}</Button>
          {!readOnly && (
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {t('campaigns.ab.save')}
            </Button>
          )}
        </>
      )}
    >
      <div className="campaign-form">
        {readOnly && test && test.status !== 'cancelled' && <p className="campaign-banner">{t('campaigns.ab.locked')}</p>}
        {problem && !problem.fields.length && problem.message && (
          <p className="campaign-error" role="alert">
            {problem.message}
          </p>
        )}
        {!!(details?.quietHours?.length || details?.contentChecks?.length) && (
          <div className="campaign-banner" role="alert">
            <ul className="campaign-list ab-problems">
              {details.quietHours?.map((q, i) => (
                <li key={`q${i}`}>
                  {q.label ? `${q.label}: ` : ''}
                  {q.message}
                </li>
              ))}
              {details.contentChecks?.map((c, i) => (
                <li key={`c${i}`}>
                  {t('campaigns.ab.check.line', { label: c.label, problem: t(`campaigns.ab.check.${c.code === 'banned_word' ? 'bannedWord' : c.code === 'unsupported_claim' ? 'claim' : c.code === 'opt_out_missing' ? 'optOut' : 'other'}` as const, { term: c.term }) })}
                </li>
              ))}
            </ul>
          </div>
        )}
        <TextField label={t('campaigns.ab.field.name')} value={draft.name} maxLength={120} required readOnly={readOnly} placeholder={t('campaigns.ab.field.namePlaceholder')} onChange={(e) => set({ name: e.target.value })} error={errors.name} />
        <div className="campaign-row">
          <SelectField label={t('campaigns.ab.field.channel')} value={draft.channel} required readOnly={readOnly} options={channels.map((c) => ({ value: c, label: t(channelKey(c)) }))} onChange={(e) => changeChannel(e.target.value as AbChannel)} error={errors.channel} />
          <SelectField
            label={t('campaigns.ab.field.variable')}
            value={draft.variable}
            required
            readOnly={readOnly}
            options={AB_VARIABLES.map((v) => ({ value: v, label: variableLabel(v), disabled: (v === 'subject' && !subjects) || (v === 'multivariate' && draft.channel !== 'email') }))}
            onChange={(e) => set({ variable: e.target.value as AbVariable, variants: draft.variants.map((v) => ({ ...v, value: '' })) })}
            error={errors.variable}
            help={!subjects ? t('campaigns.ab.noSubject') : undefined}
          />
        </div>
        <div className="campaign-row">
          <SelectField
            label={t('campaigns.ab.field.activity')}
            value={draft.activityId}
            readOnly={readOnly}
            options={[{ value: '', label: t('campaigns.ab.noActivity') }, ...activities.map((a) => ({ value: a.id, label: `${a.name} · ${localTimeText(t, a.startsAt)}` }))]}
            onChange={(e) => {
              const picked = activities.find((a) => a.id === e.target.value);
              set({ activityId: e.target.value, ...(picked && draft.variable !== 'send_time' ? { startDate: picked.startsAt.slice(0, 10), startTime: picked.startsAt.slice(11, 16) } : {}) });
            }}
            error={errors.activityId}
            help={t('campaigns.ab.activityHelp', { channel: t(activityTypeKey(draft.channel)) })}
          />
          <SelectField
            label={t('campaigns.ab.field.metric')}
            value={draft.metric}
            required
            readOnly={readOnly}
            options={AB_METRICS.map((m) => ({ value: m, label: t(`campaigns.ab.metric.${m}` as const), disabled: m === 'open' && NO_OPEN_CHANNELS.includes(draft.channel) }))}
            onChange={(e) => set({ metric: e.target.value as AbMetric })}
            error={errors.metric}
            help={NO_OPEN_CHANNELS.includes(draft.channel) ? t('campaigns.ab.noOpens') : undefined}
          />
        </div>
        <div className="campaign-row">
          <TextField label={t('campaigns.ab.field.testPercent')} value={draft.testPercent} inputMode="decimal" required readOnly={readOnly} help={t('campaigns.ab.testPercentHelp')} onChange={(e) => set({ testPercent: e.target.value })} error={errors.testPercent} />
          <TextField label={t('campaigns.ab.field.waitHours')} value={draft.waitHours} inputMode="numeric" required readOnly={readOnly} help={t('campaigns.ab.waitHelp')} onChange={(e) => set({ waitHours: e.target.value })} error={errors.waitHours} />
        </div>
        <SelectField
          label={t('campaigns.ab.field.fallback')}
          value={draft.fallback}
          readOnly={readOnly}
          options={AB_FALLBACKS.map((f) => ({ value: f, label: t(`campaigns.ab.fallback.${f === 'ask_person' ? 'askPerson' : f === 'pick_best' ? 'pickBest' : 'keepA'}` as const) }))}
          onChange={(e) => set({ fallback: e.target.value as AbFallback })}
          help={t('campaigns.ab.fallbackHelp')}
        />
        <SelectField
          label={t('experiments.ab.delivery')}
          value={draft.delivery}
          readOnly={readOnly}
          options={AB_DELIVERIES.filter((d) => d === 'practice' || draft.channel !== 'push').map((d) => ({ value: d, label: t(`experiments.ab.delivery.${d}` as const) }))}
          onChange={(e) => set({ delivery: e.target.value as AbDelivery })}
          help={t('experiments.ab.deliveryHelp')}
          error={errors.delivery}
        />
        {draft.delivery === 'real' && draft.variable !== 'send_time' && (
          <CheckboxField label={t('experiments.bandit.toggle')} checked={draft.bandit} disabled={readOnly} onChange={(e) => set({ bandit: e.target.checked })} aria-describedby="ab-bandit-help" />
        )}
        {draft.bandit && draft.delivery === 'real' && (
          <p id="ab-bandit-help" className="campaign-muted">
            {t('experiments.bandit.help')}
          </p>
        )}
        {errors.bandit && <p role="alert" className="experiments-alert">{errors.bandit}</p>}
        <div className="campaign-row">
          <SelectField
            label={t('experiments.field.method')}
            value={draft.method}
            readOnly={readOnly}
            options={METHODS.map((m) => ({ value: m, label: t(`experiments.method.${m}` as const) }))}
            onChange={(e) => set({ method: e.target.value as Method })}
            help={t('experiments.methodHelp')}
            error={errors.method}
          />
          {draft.method === 'fixed' && (
            <TextField label={t('experiments.field.planned')} value={draft.planned} inputMode="numeric" readOnly={readOnly} help={t('experiments.plannedHelp')} onChange={(e) => set({ planned: e.target.value })} error={errors.plannedPerVariant} />
          )}
        </div>
        {draft.variable !== 'send_time' && (
          <div className="campaign-row">
            <DateField label={t('campaigns.ab.field.startDate')} value={draft.startDate} required readOnly={readOnly} onChange={(e) => set({ startDate: e.target.value })} error={errors.startsAt} />
            <TimeField label={t('campaigns.ab.field.startTime')} value={draft.startTime} required readOnly={readOnly} onChange={(e) => set({ startTime: e.target.value })} />
          </div>
        )}
        {multivariate && (
          <fieldset className="campaign-fieldset">
            <legend className="h3">{t('campaigns.ab.variants')}</legend>
            <p className="campaign-muted">{t('experiments.ab.mvHelp')}</p>
            {errors.variants && (
              <p className="campaign-error" role="alert">
                {errors.variants}
              </p>
            )}
            {draft.mvSubjects.map((value, index) => (
              <TextField key={`s${index}`} label={t('experiments.ab.mvSubject', { n: String(index + 1) })} value={value} maxLength={150} required readOnly={readOnly} onChange={(e) => set({ mvSubjects: draft.mvSubjects.map((s, i) => (i === index ? e.target.value : s)) })} />
            ))}
            {draft.mvContents.map((value, index) => (
              <TextAreaField key={`c${index}`} label={t('experiments.ab.mvContent', { n: String(index + 1) })} value={value} maxLength={2000} required readOnly={readOnly} onChange={(e) => set({ mvContents: draft.mvContents.map((c, i) => (i === index ? e.target.value : c)) })} />
            ))}
            {!readOnly && (
              <div className="campaign-actions">
                {draft.mvSubjects.length < 3 && <Button icon="add" onClick={() => set({ mvSubjects: [...draft.mvSubjects, ''] })}>{t('experiments.ab.mvAddSubject')}</Button>}
                {draft.mvContents.length < 3 && <Button icon="add" onClick={() => set({ mvContents: [...draft.mvContents, ''] })}>{t('experiments.ab.mvAddContent')}</Button>}
              </div>
            )}
            <p className="campaign-muted" role="status">
              {t('experiments.ab.mvCells', { n: String(draft.mvSubjects.length * draft.mvContents.length) })}
            </p>
          </fieldset>
        )}
        {!multivariate && (
          <>
        <fieldset className="campaign-fieldset">
          <legend className="h3">{t('campaigns.ab.shared')}</legend>
          <p className="campaign-muted">{t('campaigns.ab.sharedHelp')}</p>
          {subjects && key !== 'subject' && (
            <TextField label={t(draft.channel === 'push' ? 'campaigns.ab.field.title' : 'campaigns.ab.field.subject')} value={draft.subject} maxLength={150} required readOnly={readOnly} onChange={(e) => set({ subject: e.target.value })} error={sharedError('subject')} />
          )}
          {key !== 'content' && <TextAreaField label={t('campaigns.ab.field.content')} value={draft.content} maxLength={2000} required readOnly={readOnly} onChange={(e) => set({ content: e.target.value })} error={sharedError('content')} />}
        </fieldset>
        <fieldset className="campaign-fieldset">
          <legend className="h3">{t('campaigns.ab.variants')}</legend>
          <p className={total === 1000 ? 'campaign-muted' : 'campaign-error'} role="status">
            {total === null ? t('campaigns.ab.splitInvalid') : t('campaigns.ab.splitTotal', { total: percent(total) })}
          </p>
          {errors.variants && (
            <p className="campaign-error" role="alert">
              {errors.variants}
            </p>
          )}
          {draft.variants.map((v, index) => {
            const letter = LETTERS[index]!;
            const at = (field: string) => variantError(errors, index, field);
            return (
              <div key={letter} className="ab-variant-edit">
                <div className="campaign-row">
                  <TextField label={t('campaigns.ab.field.share', { label: letter })} value={v.share} inputMode="decimal" required readOnly={readOnly} onChange={(e) => setVariant(index, { share: e.target.value })} error={at('share')} />
                  {key === 'subject' && (
                    <TextField label={t(draft.channel === 'push' ? 'campaigns.ab.field.titleOf' : 'campaigns.ab.field.subjectOf', { label: letter })} value={v.value} maxLength={150} required readOnly={readOnly} onChange={(e) => setVariant(index, { value: e.target.value })} error={at('subject')} />
                  )}
                  {key === 'offer' && <TextField label={t('campaigns.ab.field.offerOf', { label: letter })} value={v.value} maxLength={200} required readOnly={readOnly} onChange={(e) => setVariant(index, { value: e.target.value })} error={at('offer')} />}
                </div>
                {key === 'content' && <TextAreaField label={t('campaigns.ab.field.contentOf', { label: letter })} value={v.value} maxLength={2000} required readOnly={readOnly} onChange={(e) => setVariant(index, { value: e.target.value })} error={at('content')} />}
                {key === 'sendAt' && (
                  <div className="campaign-row">
                    <DateField label={t('campaigns.ab.field.sendDateOf', { label: letter })} value={v.date} required readOnly={readOnly} onChange={(e) => setVariant(index, { date: e.target.value })} error={at('sendAt')} />
                    <TimeField label={t('campaigns.ab.field.sendTimeOf', { label: letter })} value={v.time} required readOnly={readOnly} onChange={(e) => setVariant(index, { time: e.target.value })} />
                  </div>
                )}
                {!readOnly && draft.variants.length > 2 && (
                  <Button variant="tertiary" icon="delete" onClick={() => set({ variants: draft.variants.filter((_, i) => i !== index) })}>
                    {t('campaigns.ab.removeVariant', { label: letter })}
                  </Button>
                )}
              </div>
            );
          })}
          {!readOnly && (
            <div className="campaign-actions">
              {draft.variants.length < 4 && (
                <Button icon="add" onClick={() => set({ variants: [...draft.variants, { share: '0', value: '', date: draft.startDate, time: draft.startTime }] })}>
                  {t('campaigns.ab.addVariant')}
                </Button>
              )}
              <Button variant="tertiary" onClick={() => set({ variants: draft.variants.map((v, i) => ({ ...v, share: evenShares(draft.variants.length)[i]! })) })}>
                {t('campaigns.ab.splitEvenly')}
              </Button>
            </div>
          )}
        </fieldset>
          </>
        )}
        <p className="campaign-muted">{t('campaigns.ab.checksNote')}</p>
      </div>
    </SideSheet>
  );
}

function ResultsDialog(props: { page: AbTestsPage; test: AbTest; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const { test } = props;
  const opens = !NO_OPEN_CHANNELS.includes(test.channel);
  const [rows, setRows] = useState(() => test.variants.map((v) => ({ sent: String(v.result?.sent ?? v.plannedSize ?? ''), opens: String(v.result?.opens ?? ''), clicks: String(v.result?.clicks ?? ''), orders: String(v.result?.orders ?? '') })));
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);
  const whole = (value: string) => (/^\d{1,10}$/.test(value.trim()) ? Number(value.trim()) : -1);

  async function save() {
    setBusy(true);
    const result = await api(`/v1/campaigns/${props.page.campaign.id}/ab-tests/${test.id}/results`, {
      method: 'POST',
      body: { variants: rows.map((r) => ({ sent: whole(r.sent), ...(opens ? { opens: whole(r.opens) } : {}), clicks: whole(r.clicks), orders: whole(r.orders) })) },
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    props.onSaved();
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('campaigns.ab.enterResults')}
      description={t('campaigns.ab.resultsHelp')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('campaigns.activity.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('campaigns.ab.save')}
          </Button>
        </>
      }
    >
      <div className="campaign-form">
        {rows.map((r, index) => {
          const letter = test.variants[index]!.label;
          const problemOf = (name: string) => variantError(errors, index, name);
          const field = (name: 'sent' | 'opens' | 'clicks' | 'orders', label: string) => (
            <TextField label={label} value={r[name]} inputMode="numeric" required onChange={(e) => setRows(rows.map((row, i) => (i === index ? { ...row, [name]: e.target.value } : row)))} error={problemOf(name)} />
          );
          return (
            <fieldset key={letter} className="campaign-fieldset">
              <legend className="h3">{t('campaigns.ab.variantLabel', { label: letter })}</legend>
              <div className="campaign-row">
                {field('sent', t('campaigns.ab.col.sent'))}
                {opens && field('opens', t('campaigns.ab.col.opened'))}
                {field('clicks', t('campaigns.ab.col.clicked'))}
                {field('orders', t('campaigns.ab.col.ordered'))}
              </div>
            </fieldset>
          );
        })}
      </div>
    </Modal>
  );
}

function PickDialog(props: { page: AbTestsPage; test: AbTest; grouping: Grouping; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { test } = props;
  const leader = test.analysis.kind === 'winner' || test.analysis.kind === 'too_early' ? test.analysis.leader : null;
  const [label, setLabel] = useState(leader ?? 'A');
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const result = await api(`/v1/campaigns/${props.page.campaign.id}/ab-tests/${test.id}/winner`, { method: 'POST', body: { label } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onSaved();
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('campaigns.ab.pickTitle')}
      description={significanceNote(t, test, props.grouping)}
      footer={
        <>
          <Button onClick={props.onClose}>{t('campaigns.activity.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('campaigns.ab.pickConfirm', { label })}
          </Button>
        </>
      }
    >
      <div className="campaign-form">
        <SelectField label={t('campaigns.ab.field.winner')} value={label} options={test.variants.map((v) => ({ value: v.label, label: `${v.label} · ${variantTitle(t, test, v)}` }))} onChange={(e) => setLabel(e.target.value)} />
        <p className="campaign-muted">{t('campaigns.ab.pickHelp', { n: formatNumber(test.groups?.rest ?? 0, props.grouping) })}</p>
      </div>
    </Modal>
  );
}
