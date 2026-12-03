'use client';

import { Button, Card, ConfirmDialog, EmptyState, IconButton, Modal, SelectField, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { DOMAIN_STATUS_TONE, type DomainView, type PageSummary, type PagesOptions, SSL_STATUS_TONE } from '@/lib/pages';

/** A read-only value with a Copy button (records, the script line, links). */
export function CopyField(props: { label: string; value: string; multiline?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  async function copy() {
    try {
      await navigator.clipboard.writeText(props.value);
      toast.show({ tone: 'success', message: t('pages.copied') });
    } catch {
      toast.show({ tone: 'error', message: t('pages.copyFailed') });
    }
  }
  return (
    <div className="pages-copy">
      {props.multiline ? <TextAreaField label={props.label} readOnly value={props.value} rows={3} dir="ltr" /> : <TextField label={props.label} readOnly value={props.value} dir="ltr" />}
      <Button size="sm" icon="copy" onClick={() => void copy()}>
        {t('pages.copy')}
      </Button>
    </div>
  );
}

/**
 * Custom domains (M08-02): add a domain, put the two records at its DNS host (copy buttons), then
 * "Check now". Once both are found the domain is verified and a certificate is asked for; pages are
 * served on it only then. Locally the records can be added to the test DNS (names ending .example).
 */
export function DomainsPanel(props: { initial: { items: DomainView[]; cnameTarget: string }; pages: PageSummary[]; brands: PagesOptions['brands']; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState(props.initial.items);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<DomainView | null>(null);
  const [busy, setBusy] = useState('');

  const replace = (next: DomainView) => setItems((current) => current.map((item) => (item.id === next.id ? next : item)));

  async function run(domain: DomainView, action: 'check' | 'mock-dns') {
    setBusy(`${action}:${domain.id}`);
    const result = await api<DomainView>(`/v1/pages-domains/${domain.id}/${action}`, { method: 'POST' });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    replace(result.data);
    if (action === 'check') toast.show({ tone: result.data.status === 'verified' ? 'success' : 'info', message: t(`pages.domains.checked.${result.data.status}` as MessageKey) });
    else toast.show({ tone: 'success', message: t('pages.domains.mockAdded') });
  }

  async function setHome(domain: DomainView, homePageId: string) {
    const result = await api<DomainView>(`/v1/pages-domains/${domain.id}`, { method: 'PUT', body: { homePageId: homePageId || null } });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    replace(result.data);
    toast.show({ tone: 'success', message: t('pages.domains.homeSaved') });
  }

  async function remove() {
    if (!removing) return;
    setBusy(`remove:${removing.id}`);
    const result = await api(`/v1/pages-domains/${removing.id}`, { method: 'DELETE' });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setItems((current) => current.filter((item) => item.id !== removing.id));
    setRemoving(null);
    toast.show({ tone: 'success', message: t('pages.domains.removed') });
  }

  return (
    <div className="pages-stack pages-section">
      <div className="pages-row">
        <p className="muted">{t('pages.domains.intro', { target: props.initial.cnameTarget })}</p>
        {props.canEdit && props.brands.length > 0 && (
          <Button variant="primary" icon="add" onClick={() => setAdding(true)}>
            {t('pages.domains.add')}
          </Button>
        )}
      </div>
      {items.length === 0 && <EmptyState title={t('pages.domains.emptyTitle')} text={t('pages.domains.emptyText')} />}
      {items.map((domain) => {
        const pages = props.pages.filter((page) => page.brand.id === domain.brand.id && page.status !== 'archived');
        return (
          <Card
            key={domain.id}
            title={domain.domain}
            titleAs="h2"
            actions={
              <span className="pages-status">
                <StatusChip tone={DOMAIN_STATUS_TONE[domain.status]}>{t(`pages.domains.status.${domain.status}` as MessageKey)}</StatusChip>
                <StatusChip tone={SSL_STATUS_TONE[domain.ssl.status]}>{t(`pages.domains.ssl.${domain.ssl.status}` as MessageKey)}</StatusChip>
              </span>
            }
          >
            <div className="pages-stack">
              <p className="muted">
                {domain.brand.name}
                {domain.lastCheckedAt ? ` · ${t('pages.domains.lastChecked', { at: formatDateTime(t, domain.lastCheckedAt, props.timeZone) })}` : ` · ${t('pages.domains.neverChecked')}`}
              </p>
              <h3 className="pages-subhead">{t('pages.domains.records')}</h3>
              <p className="muted">{t('pages.domains.recordsHelp')}</p>
              <ol className="pages-records">
                {domain.records.map((record) => (
                  <li key={`${record.type}-${record.name}`} className="pages-record">
                    <div className="pages-record-head">
                      <strong>{record.type}</strong>
                      <StatusChip tone={record.status === 'verified' ? 'success' : record.status === 'unchecked' ? 'neutral' : 'warning'}>{t(`pages.domains.record.${record.status}` as MessageKey)}</StatusChip>
                    </div>
                    <CopyField label={t('pages.domains.recordName')} value={record.name} />
                    <CopyField label={t('pages.domains.recordValue')} value={record.value} />
                    {record.status === 'mismatch' && record.found.length > 0 && <p className="muted">{t('pages.domains.found', { values: record.found.join(', ') })}</p>}
                  </li>
                ))}
              </ol>
              <p className="muted">
                {domain.ssl.status === 'issued' && domain.ssl.expiresAt
                  ? t('pages.domains.sslIssued', { issuer: domain.ssl.issuer ?? '', date: formatDateTime(t, domain.ssl.expiresAt, props.timeZone) })
                  : domain.ssl.status === 'failed'
                    ? t('pages.domains.sslFailed', { reason: domain.ssl.reason ?? '' })
                    : t('pages.domains.sslWaiting')}
              </p>
              <SelectField
                label={t('pages.domains.homePage')}
                help={t('pages.domains.homeHelp', { domain: domain.domain })}
                value={domain.homePage?.id ?? ''}
                disabled={!props.canEdit}
                options={[{ value: '', label: t('pages.domains.noHome') }, ...pages.map((page) => ({ value: page.id, label: page.name }))]}
                onChange={(event) => void setHome(domain, event.target.value)}
              />
              {domain.status === 'verified' && (
                <p>
                  <a href={domain.url} target="_blank" rel="noopener">
                    <bdi dir="ltr">{domain.url}</bdi>
                  </a>
                </p>
              )}
              {props.canEdit && (
                <div className="pages-inline">
                  <Button variant="primary" icon="refresh" loading={busy === `check:${domain.id}`} onClick={() => void run(domain, 'check')}>
                    {t('pages.domains.checkNow')}
                  </Button>
                  {domain.mockDns && domain.status !== 'verified' && (
                    <Button icon="add" loading={busy === `mock-dns:${domain.id}`} onClick={() => void run(domain, 'mock-dns')}>
                      {t('pages.domains.mockDns')}
                    </Button>
                  )}
                  <IconButton icon="delete" label={t('pages.domains.remove')} onClick={() => setRemoving(domain)} />
                </div>
              )}
            </div>
          </Card>
        );
      })}
      {adding && <AddDomain brands={props.brands} pages={props.pages} onClose={() => setAdding(false)} onAdded={(domain) => (setItems((current) => [...current, domain]), setAdding(false))} />}
      <ConfirmDialog
        open={removing !== null}
        title={t('pages.domains.removeTitle', { domain: removing?.domain ?? '' })}
        description={t('pages.domains.removeText')}
        confirmLabel={t('pages.domains.remove')}
        busy={busy.startsWith('remove:')}
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}

function AddDomain(props: { brands: PagesOptions['brands']; pages: PageSummary[]; onClose: () => void; onAdded: (domain: DomainView) => void }) {
  const { t } = useI18n();
  const [brandId, setBrandId] = useState(props.brands[0]?.id ?? '');
  const [domain, setDomain] = useState('');
  const [homePageId, setHomePageId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const pages = props.pages.filter((page) => page.brand.id === brandId && page.status !== 'archived');

  async function add() {
    setBusy(true);
    setProblem(null);
    const result = await api<DomainView>('/v1/pages-domains', { method: 'POST', body: { brandId, domain, homePageId: homePageId || null } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    props.onAdded(result.data);
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('pages.domains.add')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('pages.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void add()}>
            {t('pages.domains.add')}
          </Button>
        </>
      }
    >
      <div className="pages-stack">
        {problem && !problem.fields?.length && <p className="pages-error">{problem.message}</p>}
        <SelectField label={t('pages.list.brand')} required value={brandId} error={errors.brandId} options={props.brands.map((item) => ({ value: item.id, label: item.name }))} onChange={(event) => (setBrandId(event.target.value), setHomePageId(''))} />
        <TextField label={t('pages.domains.domain')} help={t('pages.domains.domainHelp')} required dir="ltr" value={domain} error={errors.domain} onChange={(event) => setDomain(event.target.value)} />
        <SelectField label={t('pages.domains.homePage')} value={homePageId} error={errors.homePageId} options={[{ value: '', label: t('pages.domains.noHome') }, ...pages.map((page) => ({ value: page.id, label: page.name }))]} onChange={(event) => setHomePageId(event.target.value)} />
      </div>
    </Modal>
  );
}
