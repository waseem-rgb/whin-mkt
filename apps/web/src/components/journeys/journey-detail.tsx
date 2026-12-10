'use client';

import { Button, Card, ConfirmDialog, DataGrid, EmptyState, FactList, FilterSelect, Modal, PageHeader, SegmentedControl, SideSheet, StatusChip, SupportBanner, TabPanel, Tabs, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { Contact } from '@/lib/contacts';
import { camel, type CheckProblem, type CheckResult, type Definition, type Enrolment, ENROLMENT_TONE, type JourneyDetail as Detail, type JourneyOptions, type RunLog, STATUS_TONE, STEP_TONE, type StepStats, type TestResult, textOr } from '@/lib/journeys';
import { ContactPicker } from './contact-picker';
import { JourneyCanvas } from './journey-canvas';
import { JourneyEditor } from './journey-editor';
import { JourneyFlow } from './journey-flow';
import { conditionLabel, entryLabel, nodeLabel, triggerDetail, triggerLabel } from './journey-text';

const k = (value: string) => value as MessageKey;
const TABS = ['steps', 'contacts', 'versions', 'activity', 'api'] as const;
type Tab = (typeof TABS)[number];

/**
 * One journey (M09-02, M09-03, M09-04): its steps as a tree with counts per step, the contacts in it
 * with each one's run log, versions, the trigger log and API enrolment. Make live / pause / resume /
 * stop (journeys:activate), edit steps, test with a contact, add a contact by hand.
 */
export function JourneyDetail(props: { initial: Detail; options: JourneyOptions; canViewContacts: boolean; showMocks: boolean; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [detail, setDetail] = useState(props.initial);
  const [tab, setTab] = useState<Tab>('steps');
  const [editing, setEditing] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [testing, setTesting] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  // M09-01: the canvas works on a copy of the definition; Save writes it (a live journey: a new version).
  const [working, setWorking] = useState<Definition>(props.initial.definition);
  const [dirty, setDirty] = useState(false);
  const [checked, setChecked] = useState<CheckResult | null>(null);
  const [view, setView] = useState<'canvas' | 'list'>('canvas');
  const narrow = useNarrow();
  useEffect(() => {
    setDetail(props.initial);
    setWorking(props.initial.definition);
    setDirty(false);
  }, [props.initial]);

  const stats = useMemo((): Map<string, StepStats> => {
    return new Map(detail.steps.map((step) => [step.node.id, step.stats] as const));
  }, [detail.steps]);
  const date = (value: string | null) => (value ? formatDateTime(t, value, props.timeZone) : '');
  const statusText = t(k(`journeys.status.${detail.status}`));
  const olderVersion = detail.liveVersion !== null && detail.version !== detail.liveVersion;

  const canChange = detail.canEdit && !olderVersion && detail.status !== 'stopped';
  const nodeProblems: CheckProblem[] = checked?.problems ?? [];

  async function save(): Promise<Detail | null> {
    setBusy('save');
    const result = await api<Detail>(`/v1/journeys/${detail.id}`, { method: 'PUT', body: { definition: working } });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      await check(working);
      return null;
    }
    setDetail(result.data);
    setWorking(result.data.definition);
    setDirty(false);
    toast.show({ tone: 'success', message: t('journeys.savedToast') });
    if (checked) await check(result.data.definition);
    router.replace(`/journeys/${detail.id}`);
    router.refresh();
    return result.data;
  }

  /** Check before Make live (M09-01): every problem, on its step. */
  async function check(definition: Definition = working) {
    setBusy((current) => current ?? 'check');
    const result = await api<CheckResult>(`/v1/journeys/${detail.id}/check`, { method: 'POST', body: { definition } });
    setBusy((current) => (current === 'check' ? null : current));
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setChecked(result.data);
    if (result.data.ready) toast.show({ tone: 'success', message: t('journeys.canvas.ready') });
  }

  async function act(action: 'activate' | 'pause' | 'resume' | 'stop') {
    if (action === 'activate' && dirty && !(await save())) return;
    setBusy(action);
    setProblems([]);
    const result = await api<Detail>(`/v1/journeys/${detail.id}/${action}`, { method: 'POST' });
    setBusy(null);
    setConfirmStop(false);
    if (!result.ok) {
      // Field problems are listed on their steps by the check below; the banner just points there.
      const onSteps = result.problem.fields.filter((field) => /^definition\.(nodes\.\d+|trigger)/.test(field.field));
      const general = [...new Set(result.problem.fields.filter((field) => !onSteps.includes(field)).map((field) => field.message))];
      setProblems(result.problem.fields.length ? [...general, ...(onSteps.length ? [t('journeys.detail.seeCheck', { n: onSteps.length })] : [])] : [result.problem.message]);
      if (action === 'activate') void check(working);
      return toast.show({ tone: 'error', message: result.problem.message });
    }
    setDetail(result.data);
    setChecked(null);
    toast.show({ tone: 'success', message: t(k(`journeys.detail.${action === 'activate' ? 'activated' : action === 'pause' ? 'paused' : action === 'resume' ? 'resumed' : 'stopped'}Toast`)) });
    router.refresh();
  }

  const actions = (
    <>
      {detail.canEdit && !dirty && (
        <Button icon="edit" onClick={() => setEditing(true)}>
          {t('journeys.detail.edit')}
        </Button>
      )}
      {props.canViewContacts && detail.steps.length > 0 && (
        <Button icon="view" onClick={() => setTesting(true)}>
          {t('journeys.detail.test')}
        </Button>
      )}
      {detail.canEnrol && (
        <Button icon="add" onClick={() => setEnrolling(true)}>
          {t('journeys.detail.enrol')}
        </Button>
      )}
      {detail.canActivate && detail.status === 'live' && (
        <Button loading={busy === 'pause'} onClick={() => void act('pause')}>
          {t('journeys.detail.pause')}
        </Button>
      )}
      {detail.canActivate && (detail.status === 'live' || detail.status === 'paused') && (
        <Button variant="danger" onClick={() => setConfirmStop(true)}>
          {t('journeys.detail.stop')}
        </Button>
      )}
      {detail.canActivate && detail.status === 'paused' && (
        <Button variant="primary" loading={busy === 'resume'} onClick={() => void act('resume')}>
          {t('journeys.detail.resume')}
        </Button>
      )}
      {detail.canActivate && detail.status === 'draft' && (
        <Button variant="primary" icon="check" loading={busy === 'activate'} onClick={() => void act('activate')}>
          {t('journeys.detail.activate')}
        </Button>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title={detail.name}
        breadcrumbs={[{ label: t('journeys.title'), href: '/journeys' }, { label: detail.name }]}
        linkAs={Link}
        subtitle={
          <span className="journey-subtitle">
            <StatusChip tone={STATUS_TONE[detail.status]}>{statusText}</StatusChip>
            <span>{detail.brand.name}</span>
            {detail.liveVersion !== null && <span>{t('journeys.detail.liveVersion', { n: detail.liveVersion })}</span>}
          </span>
        }
        actions={actions}
      />
      {problems.length > 0 && (
        <SupportBanner
          tone="warning"
          title={t('journeys.detail.notReady')}
          text={
            <ul className="journey-problems">
              {problems.map((problem, index) => (
                <li key={index}>{problem}</li>
              ))}
            </ul>
          }
        />
      )}
      <Tabs id="journey" label={detail.name} items={TABS.map((id) => ({ id, label: t(k(`journeys.tab.${id}`)), ...(id === 'contacts' ? { count: detail.counts.total } : {}) }))} selected={tab} onSelect={(id) => setTab(id as Tab)} />
      <TabPanel tabsId="journey" id="steps" selected={tab === 'steps'}>
        <div className={view === 'canvas' && !narrow ? 'journey-layout is-canvas' : 'journey-layout'}>
          <div className="journey-stack">
            {olderVersion && <SupportBanner title={t('journeys.detail.version', { n: detail.version })} text={t('journeys.detail.olderVersion', { n: detail.version, live: detail.liveVersion ?? '' })} />}
            {detail.versions.length > 1 && (
              <FilterSelect
                label={t('journeys.col.version')}
                value={String(detail.version)}
                options={detail.versions.map((version) => ({ value: String(version.version), label: t('journeys.detail.version', { n: version.version }) }))}
                onChange={(event) => router.push(`/journeys/${detail.id}?version=${event.target.value}`)}
              />
            )}
            <OriginNote journey={detail} />
            <div className="journey-toolbar">
              {narrow ? (
                <p className="muted">{t('journeys.canvas.phoneNote')}</p>
              ) : (
                <SegmentedControl
                  label={t('journeys.canvas.viewLabel')}
                  value={view}
                  onChange={setView}
                  options={[
                    { value: 'canvas', label: t('journeys.canvas.viewCanvas') },
                    { value: 'list', label: t('journeys.canvas.viewList') },
                  ]}
                />
              )}
              {detail.canEdit && !olderVersion && (
                <Button icon="check" loading={busy === 'check'} onClick={() => void check()}>
                  {t('journeys.canvas.check')}
                </Button>
              )}
            </div>
            {checked && (checked.ready ? <SupportBanner title={t('journeys.canvas.ready')} text={t('journeys.canvas.readyText')} /> : <ProblemList problems={checked.problems} definition={working} />)}
            {dirty && (
              <div className="journey-savebar" role="status">
                <span>{t(detail.status === 'draft' ? 'journeys.canvas.unsaved' : 'journeys.canvas.unsavedLive')}</span>
                <Button
                  onClick={() => {
                    setWorking(detail.definition);
                    setDirty(false);
                  }}
                >
                  {t('journeys.canvas.discard')}
                </Button>
                <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>
                  {t('journeys.save')}
                </Button>
              </div>
            )}
            {view === 'canvas' && !narrow ? (
              <JourneyCanvas
                journey={detail}
                options={props.options}
                definition={working}
                stats={stats}
                readOnly={!canChange}
                problems={nodeProblems}
                onChange={(next) => {
                  setWorking(next);
                  setDirty(true);
                }}
              />
            ) : (
              <JourneyFlow definition={working} stats={stats} options={props.options} entered={detail.counts.total} />
            )}
          </div>
          <Card title={detail.name}>
            <FactList
              facts={[
                { id: 'trigger', label: t('journeys.detail.trigger'), value: `${triggerLabel(t, detail.definition.trigger.kind)} · ${triggerDetail(t, detail.definition.trigger, props.options)}` },
                { id: 'entry', label: t('journeys.detail.entry'), value: entryLabel(t, detail.definition.entry) },
                { id: 'goal', label: t('journeys.detail.goalLabel'), value: detail.definition.goal ? conditionLabel(t, detail.definition.goal.condition, props.options) : t('journeys.detail.noGoal') },
                { id: 'active', label: t('journeys.col.active'), value: detail.counts.active },
                { id: 'completed', label: t('journeys.col.completed'), value: detail.counts.completed },
                { id: 'goalMet', label: t('journeys.col.goalMet'), value: detail.counts.goalMet },
                { id: 'by', label: t('journeys.detail.createdBy'), value: detail.createdBy },
                { id: 'campaign', label: t('journeys.field.campaign'), value: detail.campaign?.name ?? '' },
              ]}
            />
            {detail.description && <p className="muted journey-description">{detail.description}</p>}
            {props.showMocks && props.canViewContacts && (detail.definition.trigger.kind === 'purchase' || detail.definition.trigger.kind === 'crm_stage_changed') && detail.status === 'live' && (
              <SimulatePanel kind={detail.definition.trigger.kind === 'purchase' ? 'purchase' : 'crm_stage'} stage={detail.definition.trigger.stage ?? null} />
            )}
          </Card>
        </div>
      </TabPanel>
      <TabPanel tabsId="journey" id="contacts" selected={tab === 'contacts'}>
        {tab === 'contacts' && <EnrolmentsTab journey={detail} timeZone={props.timeZone} />}
      </TabPanel>
      <TabPanel tabsId="journey" id="versions" selected={tab === 'versions'}>
        <DataGrid
          label={t('journeys.tab.versions')}
          rows={detail.versions}
          rowKey={(row) => String(row.version)}
          onRowOpen={(row) => router.push(`/journeys/${detail.id}?version=${row.version}`)}
          columns={[
            { id: 'version', header: t('journeys.col.version'), value: (row) => t('journeys.detail.version', { n: row.version }), mobile: 'title' },
            { id: 'published', header: t('journeys.col.published'), value: (row) => date(row.publishedAt), mobile: 'subtitle' },
            { id: 'by', header: t('journeys.col.by'), value: (row) => row.createdBy },
            { id: 'enrolments', header: t('journeys.col.enrolments'), value: (row) => row.enrolments, align: 'end', mobile: true },
          ]}
        />
      </TabPanel>
      <TabPanel tabsId="journey" id="activity" selected={tab === 'activity'}>
        {detail.triggerLog.length === 0 ? (
          <EmptyState title={t('journeys.activity.empty')} />
        ) : (
          <DataGrid
            label={t('journeys.tab.activity')}
            rows={detail.triggerLog}
            rowKey={(row) => row.id}
            columns={[
              { id: 'when', header: t('journeys.col.when'), value: (row) => date(row.at), mobile: 'subtitle' },
              { id: 'contact', header: t('journeys.col.contact'), value: (row) => row.contact?.name ?? '', render: (row) => <bdi>{row.contact?.name ?? '—'}</bdi>, mobile: 'title' },
              { id: 'event', header: t('journeys.col.event'), value: (row) => textOr(t, `journeys.trigger.${camel(row.event)}`, row.event) },
              { id: 'outcome', header: t('journeys.col.outcome'), value: (row) => textOr(t, `journeys.outcome.${camel(row.outcome)}`, row.outcome), mobile: true },
            ]}
          />
        )}
      </TabPanel>
      <TabPanel tabsId="journey" id="api" selected={tab === 'api'}>
        <ApiPanel journey={detail} />
      </TabPanel>
      {editing && (
        <JourneyEditor
          journey={detail}
          options={props.options}
          onClose={() => setEditing(false)}
          onSaved={(saved) => {
            setEditing(false);
            setDetail(saved);
            router.replace(`/journeys/${detail.id}`);
            router.refresh();
          }}
        />
      )}
      <ConfirmDialog open={confirmStop} title={t('journeys.detail.stopTitle')} description={t('journeys.detail.stopText', { n: detail.counts.active })} confirmLabel={t('journeys.detail.stop')} busy={busy === 'stop'} onCancel={() => setConfirmStop(false)} onConfirm={() => void act('stop')} />
      {testing && <TestModal journey={detail} timeZone={props.timeZone} onClose={() => setTesting(false)} />}
      {enrolling && (
        <EnrolModal
          journey={detail}
          onClose={() => setEnrolling(false)}
          onDone={() => {
            setEnrolling(false);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

function EnrolmentsTab(props: { journey: Detail; timeZone: string }) {
  const { t } = useI18n();
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<Enrolment[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void api<{ items: Enrolment[] }>(`/v1/journeys/${props.journey.id}/enrolments${status ? `?status=${status}` : ''}`).then((result) => {
      if (live) setRows(result.ok ? result.data.items : []);
    });
    return () => {
      live = false;
    };
  }, [props.journey.id, status, props.journey.counts.total]);
  const node = (id: string | null) => {
    const found = props.journey.definition.nodes.find((item) => item.id === id);
    return found ? nodeLabel(t, found.type) : '';
  };
  return (
    <div className="journey-stack">
      <FilterSelect
        label={t('journeys.contacts.filter')}
        value={status}
        options={[{ value: '', label: t('journeys.contacts.all') }, ...(['active', 'completed', 'goal_met', 'exited', 'stopped'] as const).map((value) => ({ value, label: t(k(`journeys.enrolment.${camel(value)}`)) }))]}
        onChange={(event) => setStatus(event.target.value)}
      />
      {rows !== null && rows.length === 0 ? (
        <EmptyState title={t('journeys.contacts.empty')} />
      ) : (
        <DataGrid
          label={t('journeys.tab.contacts')}
          rows={rows ?? []}
          rowKey={(row) => row.id}
          onRowOpen={(row) => setOpen(row.id)}
          columns={[
            { id: 'contact', header: t('journeys.col.contact'), value: (row) => row.contact.name, render: (row) => <bdi>{row.contact.name}</bdi>, mobile: 'title' },
            { id: 'status', header: t('journeys.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={ENROLMENT_TONE[row.status]}>{t(k(`journeys.enrolment.${camel(row.status)}`))}</StatusChip>, mobile: true },
            { id: 'step', header: t('journeys.col.step'), value: (row) => node(row.currentNode), mobile: 'subtitle' },
            { id: 'next', header: t('journeys.col.next'), value: (row) => (row.nextDueAt ? formatDateTime(t, row.nextDueAt, props.timeZone) : ''), desktopOnly: true },
            { id: 'version', header: t('journeys.col.version'), value: (row) => row.version, align: 'end', desktopOnly: true },
            { id: 'source', header: t('journeys.col.source'), value: (row) => t(k(`journeys.source.${row.source}`)), desktopOnly: true },
            { id: 'entered', header: t('journeys.col.entered'), value: (row) => formatDateTime(t, row.enteredAt, props.timeZone), desktopOnly: true },
          ]}
        />
      )}
      {open && <RunLogSheet journey={props.journey} enrolmentId={open} timeZone={props.timeZone} onClose={() => setOpen(null)} />}
    </div>
  );
}

function RunLogSheet(props: { journey: Detail; enrolmentId: string; timeZone: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [log, setLog] = useState<RunLog | null>(null);
  const load = async () => {
    const result = await api<RunLog>(`/v1/journeys/${props.journey.id}/enrolments/${props.enrolmentId}`);
    if (result.ok) setLog(result.data);
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.enrolmentId]);
  async function skipWait() {
    const result = await api(`/v1/journeys/${props.journey.id}/enrolments/${props.enrolmentId}/skip-wait`, { method: 'POST' });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('journeys.runlog.skippedToast') });
    void load();
  }
  return (
    <SideSheet open onClose={props.onClose} title={t('journeys.runlog.title', { name: log?.contact.name ?? '' })} footer={<Button onClick={props.onClose}>{t('journeys.close')}</Button>}>
      {log && (
        <div className="journey-stack">
          <span className="journey-subtitle">
            <StatusChip tone={ENROLMENT_TONE[log.status]}>{t(k(`journeys.enrolment.${camel(log.status)}`))}</StatusChip>
            <span>{t('journeys.detail.version', { n: log.version })}</span>
            <span>{formatDateTime(t, log.enteredAt, props.timeZone)}</span>
          </span>
          <ol className="journey-runlog">
            {log.steps.map((step) => (
              <li key={step.id}>
                <div className="journey-runlog-head">
                  <strong>{nodeLabel(t, step.type)}</strong>
                  <StatusChip tone={STEP_TONE[step.status]}>{t(k(`journeys.stepStatus.${step.status}`))}</StatusChip>
                </div>
                {step.outcome && <div>{textOr(t, `journeys.outcome.${camel(step.outcome)}`, step.outcome)}</div>}
                <div className="muted">
                  {step.status === 'pending' ? t('journeys.runlog.due', { at: formatDateTime(t, step.dueAt, props.timeZone) }) : formatDateTime(t, step.finishedAt ?? step.dueAt, props.timeZone)}
                  {step.attempts > 1 && ` · ${t('journeys.runlog.attempts', { n: step.attempts })}`}
                </div>
                {step.message && (
                  <div className="muted">
                    {t('journeys.runlog.message', { channel: t(k(`journeys.channel.${step.message.channel}`)), status: textOr(t, `journeys.outcome.${camel(step.message.status)}`, step.message.status) })}
                    {step.message.reasons.length > 0 && ` · ${t('journeys.runlog.reasons', { reasons: step.message.reasons.map((code) => textOr(t, `journeys.outcome.${camel(code)}`, code)).join(', ') })}`}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {log.canSkipWait && log.steps.some((step) => step.status === 'pending') && (
            <Button icon="forward" onClick={() => void skipWait()}>
              {t('journeys.runlog.skipWait')}
            </Button>
          )}
        </div>
      )}
    </SideSheet>
  );
}

function TestModal(props: { journey: Detail; timeZone: string; onClose: () => void }) {
  const { t } = useI18n();
  const [contact, setContact] = useState<Contact | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    if (!contact) return;
    setBusy(true);
    setError(null);
    const answer = await api<TestResult>(`/v1/journeys/${props.journey.id}/test`, { method: 'POST', body: { contactId: contact.id } });
    setBusy(false);
    if (!answer.ok) return setError(answer.problem.message);
    setResult(answer.data);
  }
  const resultText = (step: TestResult['path'][number]) => {
    if (step.result === 'would_wait') return t('journeys.test.result.wouldWait', { at: formatDateTime(t, step.at, props.timeZone) });
    if (step.result === 'branch_depends') return t('journeys.test.result.branchDepends', { way: t(step.ifNothing === 'yes' ? 'journeys.test.way.yes' : 'journeys.test.way.no') });
    return t(k(`journeys.test.result.${camel(step.result)}`));
  };
  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('journeys.test.title')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('journeys.close')}</Button>
          <Button variant="primary" loading={busy} disabled={!contact} onClick={() => void run()}>
            {t('journeys.test.run')}
          </Button>
        </>
      }
    >
      <div className="journey-stack">
        <p className="muted">{t('journeys.test.text')}</p>
        <ContactPicker value={contact} onChange={setContact} />
        {error && <p className="journey-error">{error}</p>}
        {result && (
          <>
            <p>
              <strong>
                <bdi>{result.contact.name}</bdi>
              </strong>{' '}
              · {result.entry === 'would_enter' ? t('journeys.test.entry.wouldEnter') : textOr(t, `journeys.outcome.${camel(result.entry)}`, result.entry)}
            </p>
            <p className="muted">{result.factsSince ? t('journeys.test.factsSince', { at: formatDateTime(t, result.factsSince, props.timeZone) }) : t('journeys.test.factsNever')}</p>
            {result.goalMetNow && <p className="muted">{t('journeys.test.goalNow')}</p>}
            <ol className="journey-runlog">
              {result.path.map((step) => (
                <li key={step.nodeId}>
                  <div className="journey-runlog-head">
                    <strong>{nodeLabel(t, step.type)}</strong>
                    <span>{resultText(step)}</span>
                  </div>
                  {step.movedToWindow && step.type !== 'wait' && <div className="muted">{t('journeys.test.movedToWindow', { at: formatDateTime(t, step.at, props.timeZone) })}</div>}
                  {step.reasons.filter((reason) => reason.outcome !== 'pass').map((reason) => (
                    <div className="muted" key={reason.code}>
                      {reason.message}
                    </div>
                  ))}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </Modal>
  );
}

function EnrolModal(props: { journey: Detail; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [contact, setContact] = useState<Contact | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function add() {
    if (!contact) return;
    setBusy(true);
    setError(null);
    const result = await api(`/v1/journeys/${props.journey.id}/enrolments`, { method: 'POST', body: { contactId: contact.id } });
    setBusy(false);
    if (!result.ok) return setError(result.problem.message);
    toast.show({ tone: 'success', message: t('journeys.enrol.addedToast', { name: contact.displayName }) });
    props.onDone();
  }
  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('journeys.enrol.title')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('journeys.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!contact} onClick={() => void add()}>
            {t('journeys.enrol.add')}
          </Button>
        </>
      }
    >
      <div className="journey-stack">
        <p className="muted">{t('journeys.enrol.text')}</p>
        <ContactPicker value={contact} onChange={setContact} />
        {error && <p className="journey-error">{error}</p>}
      </div>
    </Modal>
  );
}

/** Not in production: the WHIN-Finance / WHIN-CRM mock sends a signed event about a contact. */
function SimulatePanel(props: { kind: 'purchase' | 'crm_stage'; stage: string | null }) {
  const { t } = useI18n();
  const toast = useToast();
  const [contact, setContact] = useState<Contact | null>(null);
  const [amount, setAmount] = useState('1499.00');
  async function send() {
    if (!contact) return;
    const result = await api('/v1/journeys/simulate', { method: 'POST', body: props.kind === 'purchase' ? { kind: 'purchase', contactId: contact.id, amount } : { kind: 'crm_stage', contactId: contact.id, ...(props.stage ? { stage: props.stage } : {}) } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('journeys.simulate.sentToast') });
  }
  return (
    <div className="journey-stack journey-simulate">
      <h3>{t('journeys.simulate.title')}</h3>
      <ContactPicker value={contact} onChange={setContact} />
      {props.kind === 'purchase' && <TextField label={t('journeys.simulate.amount')} inputMode="decimal" dir="ltr" value={amount} onChange={(event) => setAmount(event.target.value)} />}
      <Button disabled={!contact} onClick={() => void send()}>
        {t(props.kind === 'purchase' ? 'journeys.simulate.purchase' : 'journeys.simulate.crm')}
      </Button>
    </div>
  );
}

function ApiPanel(props: { journey: Detail }) {
  const { t } = useI18n();
  const toast = useToast();
  const [last4, setLast4] = useState(props.journey.api.last4);
  const [secret, setSecret] = useState<string | null>(null);
  async function rotate() {
    const result = await api<{ secret: string; last4: string }>(`/v1/journeys/${props.journey.id}/api-secret`, { method: 'POST' });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setSecret(result.data.secret);
    setLast4(result.data.last4);
  }
  return (
    <Card title={t('journeys.api.title')}>
      <div className="journey-stack">
        <p className="muted">{t('journeys.api.text')}</p>
        <FactList
          facts={[
            { id: 'url', label: t('journeys.api.address'), value: props.journey.api.url, ltr: true },
            { id: 'secret', label: t('journeys.api.secret'), value: last4 ? t('journeys.api.endsWith', { last4 }) : t('journeys.api.noSecret') },
          ]}
        />
        {secret && (
          <p className="journey-secret">
            <code dir="ltr">{secret}</code>
            <span className="muted">{t('journeys.api.secretShown')}</span>
          </p>
        )}
        {props.journey.canActivate && props.journey.status !== 'stopped' && (
          <Button icon="refresh" onClick={() => void rotate()}>
            {t('journeys.api.rotate')}
          </Button>
        )}
      </div>
    </Card>
  );
}

/** Phones (and narrow windows) show the steps as a list instead of the canvas (M09-01). */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(max-width: 700px)');
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return narrow;
}

/** The problems "Check" found, each named with its step (M09-01). */
function ProblemList(props: { problems: CheckProblem[]; definition: Definition }) {
  const { t } = useI18n();
  const where = (problem: CheckProblem) => {
    const index = props.definition.nodes.findIndex((node) => node.id === problem.nodeId);
    if (index >= 0) return t('journeys.canvas.onStep', { n: index + 1, type: nodeLabel(t, props.definition.nodes[index]!.type) });
    return /^definition\.trigger/.test(problem.field) ? t('journeys.detail.trigger') : '';
  };
  return (
    <SupportBanner
      tone="warning"
      title={t('journeys.canvas.problems', { n: props.problems.length })}
      text={
        <ul className="journey-problems">
          {props.problems.map((problem) => (
            <li key={problem.field + problem.code}>{/^definition\.(nodes\.\d+\.config\.|trigger\.)/.test(problem.field) ? `${fillText(t, problem.field, props.definition)} · ${problem.message}` : where(problem) ? `${where(problem)}: ${problem.message}` : problem.message}</li>
          ))}
        </ul>
      }
    />
  );
}

/** Where the draft came from (M09-05, M09-06): the Journey agent's chip, or the starter's list to fill. */
function OriginNote(props: { journey: Detail }) {
  const { t } = useI18n();
  const origin = props.journey.originDetail;
  if (!origin || props.journey.origin === 'blank') return null;
  const fill = (origin.fill ?? []).map((item) => fillText(t, item, props.journey.definition));
  if (props.journey.origin === 'starter') {
    return (
      <SupportBanner
        icon="info"
        title={t('journeys.origin.starterTitle')}
        text={
          <>
            <p>{t('journeys.origin.starterText')}</p>
            {fill.length > 0 && (
              <ul className="journey-problems">
                {fill.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
          </>
        }
      />
    );
  }
  return (
    <AiChip
      title={t('journeys.origin.aiTitle')}
      confidence={origin.confidence ?? null}
      reasonsOpen={fill.length > 0}
      reasons={[...(origin.reasons ?? []), ...fill.map((item) => t('journeys.origin.toFill', { item }))]}
      labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why') }}
    >
      {origin.prompt && <p className="journey-ai-prompt">{t('journeys.origin.prompt', { prompt: origin.prompt })}</p>}
      {origin.explanation && <p>{origin.explanation}</p>}
      <p className="muted">{t('journeys.origin.draftOnly')}</p>
    </AiChip>
  );
}

const FILL_FIELD: Record<string, MessageKey> = {
  templateId: 'journeys.editor.template',
  template: 'journeys.editor.template',
  'offer.offer_code': 'journeys.editor.offerCode',
  'offer.offer_end_date': 'journeys.editor.offerEndDate',
  'offer.store_link': 'journeys.editor.storeLink',
  listId: 'journeys.editor.list',
  userId: 'journeys.editor.member',
  ownerId: 'journeys.editor.taskOwner',
  title: 'journeys.editor.taskTitle',
  url: 'journeys.editor.webhookUrl',
};

/** A "to fill" item in words: a field path ("definition.nodes.3.config.templateId") names its step and field; text stays as it is. */
function fillText(t: ReturnType<typeof useI18n>['t'], item: string, definition: Definition): string {
  const node = /^definition\.nodes\.(\d+)\.config\.(.+)$/.exec(item);
  if (node) {
    const step = definition.nodes[Number(node[1])];
    const field = FILL_FIELD[node[2]!] ? t(FILL_FIELD[node[2]!]!) : node[2]!.replace(/[._]/g, ' ');
    return step ? `${t('journeys.canvas.onStep', { n: Number(node[1]) + 1, type: nodeLabel(t, step.type) })}: ${field}` : field;
  }
  if (/^definition\.trigger/.test(item)) return `${t('journeys.detail.trigger')}: ${item.replace(/^definition\.trigger\.?/, '').replace(/[._]/g, ' ')}`;
  return item;
}
