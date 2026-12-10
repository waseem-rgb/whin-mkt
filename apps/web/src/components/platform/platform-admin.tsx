'use client';

// Hosted test site: the platform admin portal (/platform; admin.mkt… sends people here). The API
// (/v1/platform) decides who may use it: platform admins only (PLATFORM_ADMIN_EMAILS).
import {
  Breadcrumbs,
  Button,
  buttonClass,
  Card,
  ConfirmDialog,
  DataGrid,
  FactList,
  KpiCard,
  KpiStrip,
  PageHeader,
  StatusChip,
  type Tone,
  useToast,
} from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { ROLE_KEYS, type RoleKey, roleLabelKey } from '@/lib/session';

export type PlatformOverviewData = {
  companies: number;
  disabledCompanies: number;
  users: number;
  recentSignUps: number;
  recentDays: number;
  signUp: { open: boolean; source: 'site' | 'env' | 'reset'; envDefault: boolean };
  /** A site reset that is running or stopped half-way (sign-up stays closed until it is resumed). */
  reset?: { running: false } | { running: true; startedAt: string; by: string | null; total: number | null; done: number | null };
  pilotMode: boolean;
  mailboxUrl: string | null;
};

type CompanyStatus = 'active' | 'disabled' | 'deleted';

export type PlatformCompanyRow = {
  id: string;
  name: string;
  country: string;
  /** M19-07: india (UAE, EU, US coming). */
  dataRegion: string;
  createdAt: string;
  ownerEmail: string | null;
  users: number;
  status: CompanyStatus;
};

export type PlatformCompanyDetail = PlatformCompanyRow & {
  legalName: string;
  members: { id: string; name: string; email: string; role: string; joinedAt: string }[];
};

export type PlatformAuditRow = {
  id: string;
  at: string;
  actor: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  targetLabel: string | null;
};

const STATUS: Record<CompanyStatus, { tone: Tone; key: MessageKey }> = {
  active: { tone: 'success', key: 'platform.status.active' },
  disabled: { tone: 'warning', key: 'platform.status.disabled' },
  deleted: { tone: 'error', key: 'platform.status.deleted' },
};

const ACTIONS: Record<string, MessageKey> = {
  'sign_up.switch': 'platform.action.signUpSwitch',
  'company.disable': 'platform.action.companyDisable',
  'company.enable': 'platform.action.companyEnable',
  'company.delete': 'platform.action.companyDelete',
  'company.purge': 'platform.action.companyPurge',
  'company.purge_failed': 'platform.action.companyPurgeFailed',
  'site.reset': 'platform.action.siteReset',
  'site.reset_done': 'platform.action.siteResetDone',
  'site.reset_resumed': 'platform.action.siteResetResumed',
  'authenticator.enrolled': 'platform.action.authenticatorEnrolled',
  'admin.created': 'platform.action.adminCreated',
  'admin.reset': 'platform.action.adminReset',
  'job.retry': 'platform.action.jobRetry',
  'job.cancel': 'platform.action.jobCancel',
};

function StatusOf(props: { status: CompanyStatus }) {
  const { t } = useI18n();
  const status = STATUS[props.status];
  return <StatusChip tone={status.tone}>{t(status.key)}</StatusChip>;
}

/** Overview, Companies, Background work, Jobs, Audit log. */
export function PlatformNav(props: { current: 'overview' | 'companies' | 'background' | 'jobs' | 'audit' }) {
  const { t } = useI18n();
  const items = [
    { id: 'overview', href: '/platform', label: t('platform.nav.overview') },
    { id: 'companies', href: '/platform/companies', label: t('platform.nav.companies') },
    { id: 'background', href: '/platform/background', label: t('platform.nav.background') },
    { id: 'jobs', href: '/platform/jobs', label: t('platform.nav.jobs') },
    { id: 'audit', href: '/platform/audit', label: t('platform.nav.audit') },
  ] as const;
  return (
    <nav className="platform-nav" aria-label={t('platform.title')}>
      {items.map((item) => (
        <Link key={item.id} href={item.href} className={buttonClass(item.id === props.current ? 'primary' : 'outline', 'sm')} aria-current={item.id === props.current ? 'page' : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

// ------------------------------------------------------------ overview

export function PlatformOverview(props: { initial: PlatformOverviewData }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [data, setData] = useState(props.initial);
  const [busy, setBusy] = useState(false);
  const [resetting, setResetting] = useState(false);

  async function switchSignUp(open: boolean | null) {
    setBusy(true);
    const result = await api<PlatformOverviewData>('/v1/platform/sign-up', { method: 'PUT', body: { open } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('platform.error') });
      return;
    }
    setData(result.data);
    toast.show({ tone: 'success', message: t(result.data.signUp.open ? 'platform.signUp.openedToast' : 'platform.signUp.closedToast') });
  }

  async function reset() {
    setBusy(true);
    const result = await api<{ companies: number }>('/v1/platform/reset', { method: 'POST', body: { confirm: 'RESET' } });
    setBusy(false);
    setResetting(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('platform.error') });
      return;
    }
    toast.show({ tone: 'success', message: t('platform.reset.done', { count: result.data.companies }) });
    router.refresh();
  }

  return (
    <>
      <PageHeader title={t('platform.title')} subtitle={t('platform.subtitle')} />
      <PlatformNav current="overview" />
      <KpiStrip label={t('platform.figures')}>
        <KpiCard label={t('platform.kpi.companies')} value={data.companies} icon="building" />
        <KpiCard label={t('platform.kpi.users')} value={data.users} icon="team" />
        <KpiCard label={t('platform.kpi.recent', { days: data.recentDays })} value={data.recentSignUps} icon="calendar" />
        <KpiCard label={t('platform.kpi.disabled')} value={data.disabledCompanies} icon="lock" />
      </KpiStrip>
      <div className="platform-cards">
        <Card title={t('platform.signUp.title')} icon="person">
          <p>
            <StatusChip tone={data.signUp.open ? 'success' : 'warning'}>{t(data.signUp.open ? 'platform.signUp.open' : 'platform.signUp.closed')}</StatusChip>
          </p>
          <p className="muted">{t(data.signUp.source === 'reset' ? 'platform.signUp.sourceReset' : data.signUp.source === 'site' ? 'platform.signUp.sourceSite' : 'platform.signUp.sourceEnv')}</p>
          <div className="platform-actions">
            {data.signUp.open ? (
              <Button variant="outline" loading={busy} onClick={() => void switchSignUp(false)}>
                {t('platform.signUp.close')}
              </Button>
            ) : (
              <Button variant="primary" loading={busy} onClick={() => void switchSignUp(true)}>
                {t('platform.signUp.openAction')}
              </Button>
            )}
            {data.signUp.source === 'site' && (
              <Button variant="link" disabled={busy} onClick={() => void switchSignUp(null)}>
                {t('platform.signUp.followEnv')}
              </Button>
            )}
          </div>
        </Card>
        <Card title={t('platform.mailbox.title')} icon="mail">
          <p>{t('platform.mailbox.text')}</p>
          <p className="muted">{t('platform.mailbox.password')}</p>
          {data.mailboxUrl && (
            <a className={buttonClass('outline', 'sm')} href={data.mailboxUrl} target="_blank" rel="noreferrer">
              {t('platform.mailbox.open')}
            </a>
          )}
        </Card>
        {data.pilotMode && (
          <Card title={t('platform.reset.title')} icon="warning">
            <p>{t('platform.reset.text')}</p>
            {data.reset?.running && (
              <p className="platform-totp-error" role="status">
                {t('platform.reset.running', { at: formatDateTime(t, data.reset.startedAt, 'UTC'), by: data.reset.by ?? '-', done: data.reset.done ?? 0, total: data.reset.total ?? 0 })}
              </p>
            )}
            <Button variant="danger" disabled={busy} onClick={() => setResetting(true)}>
              {t('platform.reset.action')}
            </Button>
          </Card>
        )}
      </div>
      <ConfirmDialog
        open={resetting}
        onCancel={() => setResetting(false)}
        onConfirm={() => void reset()}
        title={t('platform.reset.confirmTitle')}
        description={t('platform.reset.confirmText')}
        confirmLabel={t('platform.reset.action')}
        typeToConfirm="RESET"
        busy={busy}
      />
    </>
  );
}

// ------------------------------------------------------------ companies

const REGION_KEYS: Record<string, MessageKey> = {
  india: 'platform.region.india',
  uae: 'platform.region.uae',
  eu: 'platform.region.eu',
  us: 'platform.region.us',
};

/** M19-07: a company's data region, in words. */
function useRegionLabel() {
  const { t } = useI18n();
  return (region: string) => (REGION_KEYS[region] ? t(REGION_KEYS[region]) : region);
}

export function PlatformCompanies(props: { items: PlatformCompanyRow[] }) {
  const { t } = useI18n();
  const regionLabel = useRegionLabel();
  const router = useRouter();
  const [search, setSearch] = useState('');
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return needle ? props.items.filter((row) => `${row.name} ${row.ownerEmail ?? ''} ${regionLabel(row.dataRegion)}`.toLowerCase().includes(needle)) : props.items;
  }, [props.items, search, regionLabel]);
  return (
    <>
      <PageHeader title={t('platform.companies.title')} count={props.items.length} subtitle={t('platform.companies.subtitle')} />
      <PlatformNav current="companies" />
      <DataGrid
        label={t('platform.companies.title')}
        rows={rows}
        rowKey={(row) => row.id}
        onRowOpen={(row) => router.push(`/platform/companies/${row.id}`)}
        search={{ value: search, onChange: setSearch, placeholder: t('platform.companies.search') }}
        columns={[
          { id: 'name', header: t('platform.col.name'), value: (row) => row.name, sortable: true, mobile: 'title' },
          { id: 'country', header: t('platform.col.country'), value: (row) => row.country, sortable: true },
          { id: 'region', header: t('platform.col.region'), value: (row) => regionLabel(row.dataRegion), sortable: true, mobile: true },
          { id: 'created', header: t('platform.col.created'), value: (row) => row.createdAt, render: (row) => formatDate(t, row.createdAt, 'UTC'), sortable: true, mobile: true },
          { id: 'owner', header: t('platform.col.owner'), value: (row) => row.ownerEmail ?? '', render: (row) => <span className="ltr">{row.ownerEmail ?? '—'}</span>, mobile: 'subtitle' },
          { id: 'users', header: t('platform.col.users'), value: (row) => row.users, align: 'end', sortable: true },
          { id: 'status', header: t('platform.col.status'), value: (row) => row.status, render: (row) => <StatusOf status={row.status} />, mobile: true },
        ]}
      />
    </>
  );
}

export function PlatformCompany(props: { initial: PlatformCompanyDetail }) {
  const { t } = useI18n();
  const regionLabel = useRegionLabel();
  const toast = useToast();
  const router = useRouter();
  const [company, setCompany] = useState(props.initial);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function setStatus(status: 'active' | 'disabled') {
    setBusy(true);
    const result = await api<PlatformCompanyDetail>(`/v1/platform/companies/${company.id}/status`, { method: 'PUT', body: { status } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('platform.error') });
      return;
    }
    setCompany(result.data);
    toast.show({ tone: 'success', message: t(status === 'active' ? 'platform.company.enabledToast' : 'platform.company.disabledToast') });
  }

  async function remove() {
    setBusy(true);
    const result = await api(`/v1/platform/companies/${company.id}`, { method: 'DELETE', body: { confirmName: company.name } });
    setBusy(false);
    setDeleting(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('platform.error') });
      router.refresh();
      return;
    }
    toast.show({ tone: 'success', message: t('platform.company.deletedToast', { name: company.name }) });
    router.push('/platform/companies');
    router.refresh();
  }

  const roleLabel = (role: string) => ((ROLE_KEYS as readonly string[]).includes(role) ? t(roleLabelKey(role as RoleKey)) : role);
  return (
    <>
      <Breadcrumbs linkAs={Link} items={[{ label: t('platform.companies.title'), href: '/platform/companies' }, { label: company.name }]} />
      <PageHeader
        title={company.name}
        subtitle={<StatusOf status={company.status} />}
        actions={
          <>
            {company.status === 'active' && (
              <Button variant="outline" loading={busy} onClick={() => void setStatus('disabled')}>
                {t('platform.company.disable')}
              </Button>
            )}
            {company.status === 'disabled' && (
              <Button variant="outline" loading={busy} onClick={() => void setStatus('active')}>
                {t('platform.company.enable')}
              </Button>
            )}
            <Button variant="danger" disabled={busy} onClick={() => setDeleting(true)}>
              {t('platform.company.delete')}
            </Button>
          </>
        }
      />
      {company.status === 'disabled' && <p className="muted">{t('platform.company.disabledNote')}</p>}
      <Card title={t('platform.company.details')}>
        <FactList
          facts={[
            { id: 'legal', label: t('platform.company.legalName'), value: company.legalName },
            { id: 'country', label: t('platform.col.country'), value: company.country },
            { id: 'region', label: t('platform.col.region'), value: regionLabel(company.dataRegion) },
            { id: 'created', label: t('platform.col.created'), value: formatDateTime(t, company.createdAt, 'UTC') },
            { id: 'owner', label: t('platform.col.owner'), value: company.ownerEmail, ltr: true },
            { id: 'id', label: t('platform.company.id'), value: company.id, ltr: true },
          ]}
        />
      </Card>
      <Card title={t('platform.company.members', { count: company.members.length })}>
        <DataGrid
          label={t('platform.company.membersLabel')}
          rows={company.members}
          rowKey={(row) => row.id}
          columns={[
            { id: 'name', header: t('platform.col.name'), value: (row) => row.name, mobile: 'title' },
            { id: 'email', header: t('platform.col.email'), value: (row) => row.email, render: (row) => <span className="ltr">{row.email}</span>, mobile: 'subtitle' },
            { id: 'role', header: t('platform.col.role'), value: (row) => roleLabel(row.role), mobile: true },
            { id: 'joined', header: t('platform.col.joined'), value: (row) => row.joinedAt, render: (row) => formatDate(t, row.joinedAt, 'UTC') },
          ]}
        />
      </Card>
      <ConfirmDialog
        open={deleting}
        onCancel={() => setDeleting(false)}
        onConfirm={() => void remove()}
        title={t('platform.company.deleteTitle', { name: company.name })}
        description={t('platform.company.deleteText')}
        confirmLabel={t('platform.company.delete')}
        typeToConfirm={company.name}
        busy={busy}
      />
    </>
  );
}

// ------------------------------------------------------------ audit log

export function PlatformAudit(props: { items: PlatformAuditRow[] }) {
  const { t } = useI18n();
  const actionLabel = (action: string) => (ACTIONS[action] ? t(ACTIONS[action]) : action);
  return (
    <>
      <PageHeader title={t('platform.audit.title')} subtitle={t('platform.audit.subtitle')} />
      <PlatformNav current="audit" />
      <DataGrid
        label={t('platform.audit.title')}
        rows={props.items}
        rowKey={(row) => row.id}
        columns={[
          { id: 'at', header: t('platform.col.when'), value: (row) => row.at, render: (row) => formatDateTime(t, row.at, 'UTC'), mobile: 'subtitle' },
          { id: 'actor', header: t('platform.col.who'), value: (row) => row.actor, render: (row) => <span className="ltr">{row.actor}</span>, mobile: true },
          { id: 'action', header: t('platform.col.action'), value: (row) => actionLabel(row.action), mobile: 'title' },
          { id: 'target', header: t('platform.col.target'), value: (row) => row.targetLabel ?? '' },
        ]}
      />
    </>
  );
}
