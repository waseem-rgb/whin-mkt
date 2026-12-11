'use client';

import { DecisionNote } from '@/components/inbox/decision-note';
import {
  Button,
  Card,
  ConfirmDialog,
  DataGrid,
  DateField,
  EmptyState,
  FactList,
  FilterSelect,
  type GridColumn,
  KpiCard,
  KpiStrip,
  PageHeader,
  SegmentedControl,
  SelectField,
  StatusChip,
  SupportBanner,
  TextAreaField,
  TextField,
  TimeField,
  useToast,
} from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import type { Translate } from '@/i18n/translate';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { reasonCodeKey } from '@/lib/broadcasts';
import { DELIVERY_TONE, deliveryStatusKey, PUSH_TONE, type PushDelivery, type PushOptions, type PushSend, type PushSummary, pushCategoryKey, pushReasonKey, pushStatusKey } from '@/lib/push';

const ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Riyadh', 'Europe/London', 'UTC'];

function reasonWords(t: Translate, code: string): string {
  return code
    .split(/,\s*/)
    .map((part) => {
      const key = pushReasonKey(part);
      const text = t(key);
      if (text !== key) return text;
      const guard = reasonCodeKey(part);
      const words = t(guard);
      return words === guard ? part : words;
    })
    .join(' · ');
}

/** "66.7 %" or a dash. */
function percent(t: Translate, value: string | null): string {
  return value === null ? '–' : t('push.report.percent', { value });
}

// ---------------------------------------------------------------- the list

/** Campaigns › Push: every push with its state and results. */
export function PushList(props: { items: PushSummary[]; canSend: boolean; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const [status, setStatus] = useState('');
  const rows = props.items.filter((item) => !status || item.status === status);
  const n = (value: number) => formatNumber(value, props.grouping);
  const columns: GridColumn<PushSummary>[] = [
    { id: 'name', header: t('push.col.name'), value: (row) => row.name, render: (row) => <Link href={`/campaigns/push/${row.id}`}>{row.name}</Link>, mobile: 'title', pinned: true },
    { id: 'status', header: t('push.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={PUSH_TONE[row.status]}>{t(pushStatusKey(row.status))}</StatusChip>, mobile: 'subtitle' },
    { id: 'brand', header: t('push.col.brand'), value: (row) => row.brand.name, desktopOnly: true },
    { id: 'when', header: t('push.col.when'), value: (row) => row.scheduledAt ?? '', render: (row) => (row.scheduledAt ? formatDateTime(t, row.scheduledAt, row.timeZone || props.timeZone) : '–') },
    { id: 'sent', header: t('push.col.sent'), value: (row) => row.sent, render: (row) => n(row.sent), align: 'end' },
    { id: 'delivered', header: t('push.col.delivered'), value: (row) => row.delivered, render: (row) => n(row.delivered), align: 'end', desktopOnly: true },
    { id: 'clicked', header: t('push.col.clicked'), value: (row) => row.clicked, render: (row) => n(row.clicked), align: 'end', desktopOnly: true },
  ];
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('push.list.title')}
        breadcrumbs={[{ label: t('campaigns.title'), href: '/campaigns' }, { label: t('push.list.title') }]}
        actions={
          props.canSend && (
            <Link className="btn btn-primary" href="/campaigns/push/new">
              {t('push.list.new')}
            </Link>
          )
        }
      />
      {props.items.length === 0 ? (
        <EmptyState title={t('push.list.empty')} text={t('push.list.emptyText')} />
      ) : (
        <DataGrid
          label={t('push.list.title')}
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          total={rows.length}
          filters={
            <FilterSelect
              label={t('push.col.status')}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              options={[{ value: '', label: t('push.list.allStatuses') }, ...(['draft', 'awaiting_approval', 'scheduled', 'sending', 'sent', 'cancelled'] as const).map((item) => ({ value: item, label: t(pushStatusKey(item)) }))]}
            />
          }
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- set-up

type Draft = { name: string; brandId: string; category: string; title: string; body: string; link: string; icon: string; language: string; segmentId: string };

/** New push, or a draft's set-up. */
export function PushForm(props: { options: PushOptions; push: PushSend | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const p = props.push;
  const firstBrand = props.options.brands.find((brand) => brand.configured) ?? props.options.brands[0];
  const [draft, setDraft] = useState<Draft>(
    p
      ? { name: p.name, brandId: p.brand.id, category: p.category, title: p.title, body: p.body, link: p.link ?? '', icon: p.icon ?? '', language: p.language, segmentId: p.audience.id }
      : { name: '', brandId: firstBrand?.id ?? '', category: 'promotional', title: '', body: '', link: '', icon: '', language: 'en', segmentId: '' },
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const set = (field: keyof Draft) => (value: string) => setDraft((current) => ({ ...current, [field]: value }));
  const brand = props.options.brands.find((item) => item.id === draft.brandId);
  const audiences = props.options.audiences.filter((item) => item.brandId === null || item.brandId === draft.brandId);

  async function save() {
    setBusy(true);
    setProblem(null);
    const result = p ? await api<PushSend>(`/v1/push/sends/${p.id}`, { method: 'PATCH', body: draft }) : await api<PushSend>('/v1/push/sends', { method: 'POST', body: draft });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('push.toast.saved') });
    if (p) router.refresh();
    else router.push(`/campaigns/push/${result.data.id}`);
  }

  return (
    <Card title={p ? t('push.form.editTitle') : t('push.form.title')} titleAs="h2">
      <div className="send-form">
        <TextField label={t('push.form.name')} value={draft.name} required maxLength={120} onChange={(e) => set('name')(e.target.value)} error={errors.name} />
        <div className="send-row">
          <SelectField label={t('push.form.brand')} value={draft.brandId} onChange={(e) => set('brandId')(e.target.value)} options={props.options.brands.map((item) => ({ value: item.id, label: item.name }))} error={errors.brandId} />
          <SelectField label={t('push.form.category')} value={draft.category} onChange={(e) => set('category')(e.target.value)} options={props.options.categories.map((item) => ({ value: item, label: t(pushCategoryKey(item)) }))} />
          <SelectField
            label={t('push.form.language')}
            value={draft.language}
            onChange={(e) => set('language')(e.target.value)}
            options={[
              { value: 'en', label: t('conversations.language.en') },
              { value: 'ar', label: t('conversations.language.ar') },
              { value: 'hi', label: t('conversations.language.hi') },
            ]}
          />
        </div>
        {brand && !brand.configured && <SupportBanner tone="warning" icon="warning" title={t('push.form.notConfiguredTitle')} text={t('push.form.notConfiguredText')} />}
        {brand?.configured && <p className="push-muted">{t('push.form.subscribers', { count: brand.subscribers })}</p>}
        <SelectField label={t('push.form.audience')} value={draft.segmentId} onChange={(e) => set('segmentId')(e.target.value)} options={[{ value: '', label: t('push.form.pickAudience') }, ...audiences.map((item) => ({ value: item.id, label: item.name }))]} error={errors.segmentId} />
        <TextField label={t('push.form.titleField')} help={t('push.form.titleHint')} value={draft.title} required maxLength={65} onChange={(e) => set('title')(e.target.value)} error={errors.title} />
        <TextAreaField wide label={t('push.form.body')} help={t('push.form.bodyHint')} value={draft.body} required rows={3} maxLength={240} onChange={(e) => set('body')(e.target.value)} error={errors.body} />
        <div className="send-row">
          <TextField label={t('push.form.link')} help={t('push.form.linkHint')} value={draft.link} onChange={(e) => set('link')(e.target.value)} error={errors.link} dir="ltr" />
          <TextField label={t('push.form.icon')} help={t('push.form.iconHint')} value={draft.icon} onChange={(e) => set('icon')(e.target.value)} error={errors.icon} dir="ltr" />
        </div>
        <div className="push-preview" aria-label={t('push.form.preview')}>
          <strong>
            <bdi>{draft.title || t('push.form.titleField')}</bdi>
          </strong>
          <bdi>{draft.body || t('push.form.body')}</bdi>
          {draft.link && (
            <bdi dir="ltr" className="push-muted">
              {draft.link}
            </bdi>
          )}
        </div>
        <div className="send-actions send-actions-end">
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {p ? t('push.form.save') : t('push.form.create')}
          </Button>
        </div>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- one push

/** One push: set-up while a draft (with who would get it), then schedule, progress, report, CSV. */
export function PushPage(props: { push: PushSend; options: PushOptions | null; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const p = props.push;
  const [cancel, setCancel] = useState(false);
  useEffect(() => {
    if (p.status !== 'sending' && p.status !== 'scheduled' && p.status !== 'awaiting_approval') return;
    const timer = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(timer);
  }, [p.status, router]);
  async function doCancel() {
    setCancel(false);
    const result = await api<PushSend>(`/v1/push/sends/${p.id}/cancel`, { method: 'POST' });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('push.toast.cancelled') });
    router.refresh();
  }
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={p.name}
        breadcrumbs={[
          { label: t('campaigns.title'), href: '/campaigns' },
          { label: t('push.list.title'), href: '/campaigns/push' },
          { label: p.name },
        ]}
        actions={
          <>
            <StatusChip tone={PUSH_TONE[p.status]}>{t(pushStatusKey(p.status))}</StatusChip>
            {p.can.cancel && (
              <Button variant="outline" onClick={() => setCancel(true)}>
                {t('push.page.cancel')}
              </Button>
            )}
            {p.can.export && p.status !== 'draft' && (
              <a className="btn btn-outline" href={`/api/v1/push/sends/${p.id}/report.csv`} download>
                {t('push.page.csv')}
              </a>
            )}
          </>
        }
      />
      {p.status === 'awaiting_approval' && <SupportBanner tone="info" icon="clock" title={t('push.awaiting.title')} text={t('push.awaiting.text')} />}
      {p.status === 'draft' && <DecisionNote recordType="push_send" recordId={p.id} refreshKey={p.status} />}
      <div className="send-layout">
        <div className="send-stack">
          {p.status === 'draft' && p.can.edit && props.options ? <PushForm options={props.options} push={p} /> : <Summary push={p} timeZone={props.timeZone} />}
          {p.status !== 'draft' && <Report push={p} timeZone={props.timeZone} grouping={props.grouping} />}
        </div>
        <div className="send-stack">
          <Audience push={p} grouping={props.grouping} timeZone={props.timeZone} />
          {p.can.schedule && <Schedule push={p} timeZone={props.timeZone} />}
        </div>
      </div>
      <ConfirmDialog open={cancel} onCancel={() => setCancel(false)} onConfirm={() => void doCancel()} title={t('push.page.cancelTitle')} description={t('push.page.cancelText', { name: p.name })} confirmLabel={t('push.page.cancel')} />
    </>
  );
}

function Summary(props: { push: PushSend; timeZone: string }) {
  const { t } = useI18n();
  const p = props.push;
  return (
    <Card title={t('push.page.message')} titleAs="h2">
      <div className="push-preview">
        <strong>
          <bdi>{p.title}</bdi>
        </strong>
        <bdi>{p.body}</bdi>
        {p.link && (
          <bdi dir="ltr" className="push-muted">
            {p.link}
          </bdi>
        )}
      </div>
      <FactList
        facts={[
          { id: 'brand', label: t('push.form.brand'), value: p.brand.name },
          { id: 'audience', label: t('push.form.audience'), value: p.audience.name ?? '–' },
          { id: 'category', label: t('push.form.category'), value: t(pushCategoryKey(p.category)) },
          { id: 'when', label: t('push.col.when'), value: p.scheduledAt ? `${formatDateTime(t, p.scheduledAt, p.timeZone || props.timeZone)} (${p.timeZone})` : '–' },
          { id: 'by', label: t('push.page.createdBy'), value: p.createdBy || '–' },
          { id: 'mode', label: t('push.settings.mode'), value: p.mode === 'live' ? t('push.settings.modeLive') : t('push.settings.modeMock') },
        ]}
      />
    </Card>
  );
}

function Audience(props: { push: PushSend; grouping: Grouping; timeZone: string }) {
  const { t } = useI18n();
  const b = props.push.breakdown;
  const n = (value: number) => formatNumber(value, props.grouping);
  if (!b) return null;
  return (
    <Card title={t('push.audience.title')} titleAs="h2">
      <dl className="send-breakdown">
        <div>
          <dt>{t('push.audience.members')}</dt>
          <dd>{n(b.members)}</dd>
        </div>
        <div>
          <dt>{t('push.audience.subscribers')}</dt>
          <dd>{n(b.subscribers)}</dd>
        </div>
        <div>
          <dt>{t('push.audience.notSubscribed')}</dt>
          <dd>{n(b.notSubscribed)}</dd>
        </div>
        <div>
          <dt>{t('push.audience.noConsent')}</dt>
          <dd>{n(b.noConsent)}</dd>
        </div>
        <div>
          <dt>{t('push.audience.blocked')}</dt>
          <dd>{n(b.blocked)}</dd>
        </div>
        <div>
          <dt>{t('push.audience.willSend')}</dt>
          <dd>{n(b.willSend)}</dd>
        </div>
      </dl>
      {b.moved > 0 && props.push.firstAt && <SupportBanner tone="info" icon="clock" title={t('push.audience.movedTitle', { count: b.moved })} text={t('push.audience.movedText', { first: formatDateTime(t, props.push.firstAt, props.push.timeZone || props.timeZone) })} />}
      {props.push.compliance && props.push.compliance.reasons.length > 0 && (
        <ul className="send-results">
          {props.push.compliance.reasons.map((reason) => (
            <li key={reason.code}>
              <StatusChip tone={reason.outcome === 'block' ? 'error' : 'warning'}>{n(reason.count)}</StatusChip> {reasonWords(t, reason.code)}
            </li>
          ))}
        </ul>
      )}
      <p className="push-muted">{t('push.audience.guardNote')}</p>
    </Card>
  );
}

function Schedule(props: { push: PushSend; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [when, setWhen] = useState<'now' | 'later'>('later');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('11:00');
  const [zone, setZone] = useState(props.push.timeZone && props.push.timeZone !== 'UTC' ? props.push.timeZone : props.timeZone);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const zones = [...new Set([props.timeZone, ...ZONES])];
  async function go() {
    setConfirm(false);
    setBusy(true);
    setProblem(null);
    const result = await api<PushSend>(`/v1/push/sends/${props.push.id}/schedule`, { method: 'POST', body: when === 'now' ? { when, timeZone: zone } : { when, at: `${date}T${time}`, timeZone: zone } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: result.data.status === 'awaiting_approval' ? t('push.toast.awaiting') : when === 'now' ? t('push.toast.sending') : t('push.toast.scheduled') });
    router.refresh();
  }
  return (
    <Card title={t('push.schedule.title')} titleAs="h2">
      <div className="send-form">
        <SegmentedControl
          label={t('push.schedule.when')}
          value={when}
          onChange={(value) => setWhen(value as 'now' | 'later')}
          options={[
            { value: 'later', label: t('push.schedule.later') },
            { value: 'now', label: t('push.schedule.now') },
          ]}
        />
        <div className="send-row">
          {when === 'later' && (
            <>
              <DateField label={t('push.schedule.date')} value={date} required onChange={(e) => setDate(e.target.value)} error={fieldErrors(problem).at} />
              <TimeField label={t('push.schedule.time')} value={time} required onChange={(e) => setTime(e.target.value)} />
            </>
          )}
          <SelectField label={t('push.schedule.zone')} value={zone} options={zones.map((item) => ({ value: item, label: item }))} onChange={(e) => setZone(e.target.value)} />
        </div>
        <p className="push-muted">{t('push.schedule.windowHelp')}</p>
        <div className="send-actions send-actions-end">
          <Button variant="primary" icon="bell" loading={busy} disabled={!props.push.configured || (when === 'later' && !date)} onClick={() => (when === 'now' ? setConfirm(true) : void go())}>
            {when === 'now' ? t('push.schedule.sendNow') : t('push.schedule.schedule')}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirm}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void go()}
        title={t('push.schedule.confirmTitle')}
        description={t('push.schedule.confirmText', { name: props.push.name, count: props.push.breakdown?.willSend ?? 0 })}
        confirmLabel={t('push.schedule.sendNow')}
      />
    </Card>
  );
}

function Report(props: { push: PushSend; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const p = props.push;
  const s = p.stats;
  const n = (value: number) => formatNumber(value, props.grouping);
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<PushDelivery[] | null>(null);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let live = true;
    void api<{ items: PushDelivery[] }>(`/v1/push/sends/${p.id}/deliveries${status ? `?status=${status}` : ''}`).then((result) => {
      if (live) setRows(result.ok ? result.data.items : []);
    });
    return () => {
      live = false;
    };
  }, [p.id, status, s.sent, s.delivered, s.clicked]);
  async function simulate(event: 'delivered' | 'clicked' | 'opened') {
    setBusy(event);
    const result = await api<{ changed: number }>(`/v1/push/sends/${p.id}/simulate`, { method: 'POST', body: { event } });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('push.toast.simulated', { count: result.data.changed }) });
    router.refresh();
  }
  const columns: GridColumn<PushDelivery>[] = [
    { id: 'contact', header: t('push.col.contact'), value: (row) => row.contact, render: (row) => (row.contactId ? <Link href={`/audience/${row.contactId}`}>{row.contact || '–'}</Link> : row.contact), mobile: 'title', pinned: true },
    { id: 'status', header: t('push.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={DELIVERY_TONE[row.status] ?? 'neutral'}>{t(deliveryStatusKey(row.status))}</StatusChip>, mobile: 'subtitle' },
    { id: 'clicked', header: t('push.col.clicked'), value: (row) => row.clickedAt ?? '', render: (row) => (row.clickedAt ? formatDateTime(t, row.clickedAt, props.timeZone) : '–'), desktopOnly: true },
    { id: 'reason', header: t('push.col.reason'), value: (row) => row.reason ?? '', render: (row) => (row.reason ? reasonWords(t, row.reason) : '–'), desktopOnly: true },
    { id: 'when', header: t('push.col.when'), value: (row) => row.sentAt ?? row.dueAt, render: (row) => `${formatDateTime(t, row.sentAt ?? row.dueAt, props.timeZone)}${row.moved ? ` · ${t('push.report.moved')}` : ''}` },
  ];
  return (
    <>
      <KpiStrip label={t('push.report.title')}>
        <KpiCard label={t('push.report.sent')} value={n(s.sent)} icon="bell" />
        <KpiCard label={t('push.report.delivered')} value={n(s.delivered)} unit={percent(t, s.deliveryRate)} icon="check" />
        <KpiCard label={t('push.report.clicked')} value={n(s.clicked)} unit={percent(t, s.clickRate)} icon="external" />
        <KpiCard label={t('push.report.failed')} value={n(s.failed + s.skipped)} icon="warning" />
      </KpiStrip>
      {p.can.simulate && (
        <Card title={t('push.simulate.title')} titleAs="h2">
          <p className="push-muted">{t('push.simulate.text')}</p>
          <div className="send-actions">
            <Button variant="outline" loading={busy === 'delivered'} onClick={() => void simulate('delivered')}>
              {t('push.simulate.delivered')}
            </Button>
            <Button variant="outline" loading={busy === 'clicked'} onClick={() => void simulate('clicked')}>
              {t('push.simulate.clicked')}
            </Button>
            <Button variant="outline" loading={busy === 'opened'} onClick={() => void simulate('opened')}>
              {t('sending.push.simulateOpened')}
            </Button>
          </div>
        </Card>
      )}
      <DataGrid
        label={t('push.report.deliveries')}
        columns={columns}
        rows={rows ?? []}
        loading={rows === null}
        rowKey={(row) => row.id}
        total={rows?.length ?? 0}
        filters={
          <FilterSelect
            label={t('push.col.status')}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={[{ value: '', label: t('push.list.allStatuses') }, ...(['sent', 'delivered', 'clicked', 'failed', 'skipped', 'queued', 'cancelled'] as const).map((item) => ({ value: item, label: t(deliveryStatusKey(item)) }))]}
          />
        }
      />
    </>
  );
}
