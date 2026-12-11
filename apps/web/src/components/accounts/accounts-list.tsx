'use client';

import { Button, Card, DataGrid, EmptyState, FilterSelect, type GridColumn, PageHeader, SearchField, SelectField, SideSheet, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { type Account, type AccountDetail, type AccountSuggestion, SIZE_BANDS, SIZE_KEYS, type SizeBand } from '@/lib/accounts';
import { api, fieldErrors } from '@/lib/api-client';
import { AudienceTabs } from '../segments/segments-list';

export type AccountsQuery = { q: string; industry: string; size: string; minScore: string };

/**
 * Audience › Accounts (M21-05): accounts with filters and score, and accounts suggested from the
 * contacts' work email domains (free mail never makes an account).
 */
export function AccountsList(props: { items: Account[]; industries: string[]; suggestions: AccountSuggestion[]; canEdit: boolean; query: AccountsQuery }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [adding, setAdding] = useState<{ name: string; domain: string } | null>(null);
  const [q, setQ] = useState(props.query.q);

  const go = (next: Partial<AccountsQuery>) => {
    const query = { ...props.query, ...next };
    const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== ''));
    router.push(`/audience/accounts${params.size ? `?${params}` : ''}`);
  };

  const columns: GridColumn<Account>[] = [
    { id: 'name', header: t('accounts.col.name'), value: (item) => item.name, render: (item) => <Link href={`/audience/accounts/${item.id}`}>{item.name}</Link>, mobile: 'title' },
    { id: 'domain', header: t('accounts.col.domain'), value: (item) => item.domain ?? '', render: (item) => (item.domain ? <bdi dir="ltr">{item.domain}</bdi> : '—'), mobile: 'subtitle' },
    { id: 'industry', header: t('accounts.col.industry'), value: (item) => item.industry ?? '—' },
    { id: 'size', header: t('accounts.col.size'), value: (item) => (item.sizeBand ? t(SIZE_KEYS[item.sizeBand]) : '—') },
    { id: 'members', header: t('accounts.col.members'), value: (item) => item.memberCount, align: 'end' },
    {
      id: 'score',
      header: t('accounts.col.score'),
      value: (item) => item.score,
      render: (item) => <StatusChip tone={item.score >= 70 ? 'success' : item.score >= 40 ? 'info' : 'neutral'}>{t('accounts.scoreOf', { score: item.score })}</StatusChip>,
      align: 'end',
      mobile: true,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('accounts.title')}
        count={props.items.length}
        subtitle={t('accounts.subtitle')}
        actions={
          props.canEdit ? (
            <Button icon="add" variant="primary" onClick={() => setAdding({ name: '', domain: '' })}>
              {t('accounts.add')}
            </Button>
          ) : undefined
        }
      />
      <AudienceTabs selected="accounts" />
      <div className="accounts-filters">
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            go({ q });
          }}
        >
          <SearchField label={t('accounts.filter.search')} value={q} onChange={(event) => setQ(event.target.value)} />
        </form>
        <FilterSelect
          label={t('accounts.filter.industry')}
          value={props.query.industry}
          options={[{ value: '', label: t('accounts.filter.any') }, ...props.industries.map((industry) => ({ value: industry, label: industry }))]}
          onChange={(event) => go({ industry: event.target.value })}
        />
        <FilterSelect
          label={t('accounts.filter.size')}
          value={props.query.size}
          options={[{ value: '', label: t('accounts.filter.any') }, ...SIZE_BANDS.map((band) => ({ value: band, label: t(SIZE_KEYS[band]) }))]}
          onChange={(event) => go({ size: event.target.value })}
        />
        <FilterSelect
          label={t('accounts.filter.minScore')}
          value={props.query.minScore}
          options={[{ value: '', label: t('accounts.filter.any') }, ...['20', '40', '60', '80'].map((value) => ({ value, label: value }))]}
          onChange={(event) => go({ minScore: event.target.value })}
        />
      </div>
      <DataGrid
        label={t('accounts.title')}
        columns={columns}
        rows={props.items}
        rowKey={(item) => item.id}
        rowLabel={(item) => item.name}
        empty={<EmptyState icon="building" title={t('accounts.empty')} text={t('accounts.emptyHint')} />}
      />
      {props.suggestions.length > 0 && (
        <Card title={t('accounts.suggestions')} titleAs="h2" className="accounts-suggestions">
          <p className="muted">{t('accounts.suggestionsHint')}</p>
          <ul className="identity-identifiers">
            {props.suggestions.map((item) => (
              <li key={item.domain}>
                <bdi dir="ltr" className="identity-kind">
                  {item.domain}
                </bdi>
                <span className="muted small">{t('accounts.suggestionPeople', { count: item.contacts, examples: item.examples.join(', ') })}</span>
                {props.canEdit && (
                  <Button size="sm" variant="outline" onClick={() => setAdding({ name: nameOf(item.domain), domain: item.domain })}>
                    {t('accounts.createFrom')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {adding && (
        <AccountSheet
          initial={{ name: adding.name, domain: adding.domain, industry: '', sizeBand: '', country: '' }}
          onClose={() => setAdding(null)}
          onSaved={(account) => {
            setAdding(null);
            toast.show({ tone: 'success', message: t('accounts.created', { name: account.name }) });
            router.push(`/audience/accounts/${account.id}`);
          }}
        />
      )}
    </>
  );
}

/** "acme-retail.co.in" → "Acme-retail" (a starting point for the name). */
function nameOf(domain: string): string {
  const first = domain.split('.')[0] ?? domain;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

type SheetValues = { name: string; domain: string; industry: string; sizeBand: SizeBand | ''; country: string };

/** Add or edit an account (name, domain, industry, size, country). */
export function AccountSheet(props: { initial: SheetValues; accountId?: string; onClose: () => void; onSaved: (account: AccountDetail) => void }) {
  const { t } = useI18n();
  const [values, setValues] = useState<SheetValues>(props.initial);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (field: keyof SheetValues) => (event: { target: { value: string } }) => setValues((before) => ({ ...before, [field]: event.target.value }));

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!values.name.trim()) return setErrors({ name: t('settings.error.required') });
    setBusy(true);
    const body = {
      name: values.name.trim(),
      domain: values.domain.trim() || null,
      industry: values.industry.trim() || null,
      sizeBand: values.sizeBand || null,
      country: values.country.trim().toUpperCase() || null,
    };
    const result = props.accountId
      ? await api<AccountDetail>(`/v1/accounts/${props.accountId}`, { method: 'PATCH', body })
      : await api<AccountDetail>('/v1/accounts', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      setProblem(result.problem.fields.length ? null : result.problem.message || t('accounts.saveFailed'));
      return;
    }
    props.onSaved(result.data);
  }

  return (
    <SideSheet
      open
      dirty={JSON.stringify(values) !== JSON.stringify(props.initial)}
      onClose={props.onClose}
      title={props.accountId ? t('accounts.editTitle') : t('accounts.addTitle')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('accounts.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {props.accountId ? t('accounts.save') : t('accounts.add')}
          </Button>
        </>
      )}
    >
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        {problem && (
          <p className="settings-problem" role="alert">
            {problem}
          </p>
        )}
        <TextField label={t('accounts.field.name')} value={values.name} required maxLength={200} error={errors.name} onChange={set('name')} />
        <TextField label={t('accounts.field.domain')} help={t('accounts.field.domainHelp')} value={values.domain} dir="ltr" error={errors.domain} onChange={set('domain')} />
        <TextField label={t('accounts.field.industry')} value={values.industry} maxLength={80} error={errors.industry} onChange={set('industry')} />
        <SelectField
          label={t('accounts.field.size')}
          value={values.sizeBand}
          error={errors.sizeBand}
          options={[{ value: '', label: t('accounts.field.none') }, ...SIZE_BANDS.map((band) => ({ value: band, label: t(SIZE_KEYS[band]) }))]}
          onChange={set('sizeBand')}
        />
        <TextField label={t('accounts.field.country')} help={t('accounts.field.countryHelp')} value={values.country} maxLength={2} dir="ltr" error={errors.country} onChange={set('country')} />
      </form>
    </SideSheet>
  );
}
