'use client';

import { Button, CheckboxField, DataGrid, EmptyState, FactList, Modal, SelectField, SideSheet, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { type Grouping, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type Audience, type AudienceDetail, type AudiencesAnswer, AUDIENCE_TONES, codePart } from '@/lib/ads';
import { api } from '@/lib/api-client';

/**
 * M13-02: ad audiences made from segments. Only people with the consent the country pack asks for
 * are sent, and only as hashes; the list refreshes each morning (company time) and people who
 * withdraw consent or are erased are taken out within minutes. Look-alikes where the platform has
 * them. segments:edit makes and changes them; Agency members and Viewers only read.
 */
export function AudiencesPanel(props: { initial: AudiencesAnswer; country: string; timeZone: string; grouping: Grouping; onChanged: () => void }) {
  const { t } = useI18n();
  const [answer, setAnswer] = useState(props.initial);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const n = (value: number) => formatNumber(value, props.grouping);
  const purposes = (list: string[]) => list.map((one) => t(`ads.purpose.${one}` as MessageKey)).join(', ');

  async function reload() {
    const result = await api<AudiencesAnswer>('/v1/ads/audiences');
    if (result.ok) setAnswer(result.data);
    props.onChanged();
  }

  const kindText = (row: Audience) => (row.kind === 'lookalike' && row.lookalike ? t(`ads.audience.kind.${row.lookalike.kind}` as MessageKey, { percent: String(row.lookalike.percent), country: row.lookalike.country }) : t('ads.audience.kind.list'));
  return (
    <div className="ads-stack ads-section">
      <div className="ads-toolbar">
        <p className="ads-muted">
          {t('ads.audiences.rule', { requires: purposes(answer.consentRule.requires), email: purposes(answer.consentRule.identifiers.email), phone: purposes(answer.consentRule.identifiers.phone) })}
        </p>
        {answer.canEdit && (
          <div className="ads-toolbar-actions">
            <Button variant="primary" icon="add" disabled={answer.accounts.length === 0} onClick={() => setCreating(true)}>
              {t('ads.audiences.new')}
            </Button>
          </div>
        )}
      </div>
      {answer.items.length === 0 ? (
        <EmptyState title={t('ads.audiences.emptyTitle')} text={t(answer.canEdit ? 'ads.audiences.emptyText' : 'ads.audiences.emptyTextReadOnly')} />
      ) : (
        <DataGrid
          label={t('ads.tab.audiences')}
          rows={answer.items}
          rowKey={(row) => row.id}
          onRowOpen={(row) => setOpenId(row.id)}
          columns={[
            { id: 'name', header: t('ads.audience.name'), value: (row) => row.name, render: (row) => <bdi>{row.name}</bdi>, mobile: 'title', sortable: true },
            { id: 'kind', header: t('ads.audience.kind'), value: kindText, mobile: 'subtitle' },
            { id: 'account', header: t('ads.campaign.account'), value: (row) => `${t(`ads.platform.${row.account.platform}` as MessageKey)} · ${row.account.name}`, desktopOnly: true, sortable: true },
            { id: 'from', header: t('ads.audience.from'), value: (row) => row.segment?.name ?? row.source?.name ?? '', render: (row) => <bdi>{row.segment?.name ?? row.source?.name ?? ''}</bdi>, desktopOnly: true },
            { id: 'members', header: t('ads.audience.members'), value: (row) => (row.kind === 'lookalike' ? row.platformSize : row.members), render: (row) => <span className="ads-number">{n(row.kind === 'lookalike' ? row.platformSize : row.members)}</span>, align: 'end', sortable: true, mobile: true },
            {
              id: 'status',
              header: t('ads.audience.status'),
              value: (row) => t(`ads.audience.status.${row.status}` as MessageKey),
              render: (row) => (
                <span className="ads-stack">
                  <StatusChip tone={row.lastError ? 'warning' : AUDIENCE_TONES[row.status]}>{t(`ads.audience.status.${row.status}` as MessageKey)}</StatusChip>
                  {row.lastError && <span className="ads-error">{t(`ads.error.${codePart(row.lastError)}` as MessageKey)}</span>}
                </span>
              ),
            },
          ]}
        />
      )}
      {creating && <CreateModal answer={answer} onClose={() => setCreating(false)} onCreated={(id) => (setCreating(false), void reload(), setOpenId(id))} />}
      {openId && <AudienceSheet id={openId} country={props.country} timeZone={props.timeZone} grouping={props.grouping} answer={answer} onClose={() => setOpenId(null)} onChanged={() => void reload()} onOpen={setOpenId} />}
    </div>
  );
}

function CreateModal(props: { answer: AudiencesAnswer; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useI18n();
  const [accountId, setAccountId] = useState(props.answer.accounts[0]?.id ?? '');
  const account = props.answer.accounts.find((one) => one.id === accountId);
  const segments = props.answer.segments.filter((one) => one.brandId === null || one.brandId === account?.brand.id);
  const [segmentId, setSegmentId] = useState('');
  const [name, setName] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setProblem(null);
    const result = await api<AudienceDetail>('/v1/ads/audiences', { method: 'POST', body: { accountId, segmentId, name, autoRefresh } });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem.fields[0]?.message ?? result.problem.message);
    props.onCreated(result.data.id);
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('ads.audiences.new')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('ads.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!accountId || !segmentId || !name.trim()} onClick={() => void create()}>
            {t('ads.audiences.create')}
          </Button>
        </>
      }
    >
      <div className="ads-stack">
        <SelectField
          label={t('ads.audience.account')}
          value={accountId}
          required
          options={props.answer.accounts.map((one) => ({ value: one.id, label: `${t(`ads.platform.${one.platform}` as MessageKey)} · ${one.name} (${one.brand.name})` }))}
          onChange={(event) => (setAccountId(event.target.value), setSegmentId(''))}
        />
        <SelectField
          label={t('ads.audience.segment')}
          value={segmentId}
          required
          options={[{ value: '', label: t('ads.audience.pickSegment') }, ...segments.map((one) => ({ value: one.id, label: one.name }))]}
          onChange={(event) => {
            setSegmentId(event.target.value);
            if (!name) setName(segments.find((one) => one.id === event.target.value)?.name ?? '');
          }}
        />
        <TextField label={t('ads.audience.name')} value={name} required maxLength={120} onChange={(event) => setName(event.target.value)} />
        <CheckboxField label={t('ads.audience.autoRefresh')} checked={autoRefresh} onChange={(event) => setAutoRefresh(event.target.checked)} />
        {account && <p className="ads-muted">{t('ads.audience.identifiers', { list: account.identifiers.map((one) => t(`ads.identifier.${one}` as MessageKey)).join(', ') })}</p>}
        <p className="ads-muted">{t('ads.audience.hashNote')}</p>
        {problem && (
          <p role="alert" className="field-error">
            {problem}
          </p>
        )}
      </div>
    </Modal>
  );
}

function AudienceSheet(props: { id: string; country: string; timeZone: string; grouping: Grouping; answer: AudiencesAnswer; onClose: () => void; onChanged: () => void; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [item, setItem] = useState<AudienceDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [lookalike, setLookalike] = useState(false);
  const n = (value: number) => formatNumber(value, props.grouping);
  const when = (iso: string | null) => (iso ? formatDateTime(t, iso, props.timeZone) : '');

  useEffect(() => {
    void api<AudienceDetail>(`/v1/ads/audiences/${props.id}`).then((result) => (result.ok ? setItem(result.data) : setFailed(true)));
  }, [props.id]);

  async function act(path: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown, done?: MessageKey) {
    if (!item) return;
    setBusy(true);
    setProblem(null);
    const result = await api<AudienceDetail>(`/v1/ads/audiences/${item.id}${path}`, { method, ...(body === undefined ? {} : { body }) });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem.fields[0]?.message ?? result.problem.message);
    if (done) toast.show({ tone: 'success', message: t(done) });
    props.onChanged();
    if (method === 'DELETE') return props.onClose();
    if (result.data?.id) setItem((now) => ({ ...result.data, log: result.data.log ?? now?.log ?? [], lookalikes: result.data.lookalikes ?? now?.lookalikes ?? [] }));
  }

  const rules = item ? props.answer.accounts.find((one) => one.id === item.account.id)?.lookalike ?? null : null;
  return (
    <SideSheet open onClose={props.onClose} title={item ? item.name : t('ads.loading')} footer={(requestClose) => <Button onClick={requestClose}>{t('ads.close')}</Button>}>
      {failed && <p role="alert">{t('ads.loadFailed')}</p>}
      {item && (
        <div className="ads-stack">
          {item.lastError && (
            <p className="ads-banner" role="status">
              {t('ads.audience.errorText', { error: t(`ads.error.${codePart(item.lastError)}` as MessageKey) })}
            </p>
          )}
          <FactList
            facts={[
              { id: 'status', label: t('ads.audience.status'), value: <StatusChip tone={AUDIENCE_TONES[item.status]}>{t(`ads.audience.status.${item.status}` as MessageKey)}</StatusChip> },
              { id: 'account', label: t('ads.campaign.account'), value: `${t(`ads.platform.${item.account.platform}` as MessageKey)} · ${item.account.name}` },
              { id: 'from', label: t('ads.audience.from'), value: item.segment?.name ?? item.source?.name ?? '' },
              ...(item.kind === 'customer_list'
                ? [
                    { id: 'members', label: t('ads.audience.members'), value: n(item.members) },
                    { id: 'noConsent', label: t('ads.audience.excludedNoConsent'), value: n(item.excludedNoConsent) },
                    { id: 'noIdentifier', label: t('ads.audience.excludedNoIdentifier'), value: n(item.excludedNoIdentifier) },
                    ...(item.pendingRemovals > 0 ? [{ id: 'pending', label: t('ads.audience.pendingRemovals'), value: n(item.pendingRemovals) }] : []),
                    { id: 'auto', label: t('ads.audience.autoRefresh'), value: t(item.autoRefresh ? 'ads.yes' : 'ads.no') },
                  ]
                : [
                    { id: 'kind', label: t('ads.audience.kind'), value: item.lookalike ? t(`ads.audience.kind.${item.lookalike.kind}` as MessageKey, { percent: String(item.lookalike.percent), country: item.lookalike.country }) : '' },
                    { id: 'size', label: t('ads.audience.platformSize'), value: n(item.platformSize) },
                  ]),
              { id: 'refreshed', label: t('ads.audience.lastRefreshed'), value: when(item.lastRefreshedAt) },
              { id: 'created', label: t('ads.audience.created'), value: t('ads.account.connectedBy', { name: item.createdBy, date: when(item.createdAt) }) },
            ]}
          />
          <p className="ads-muted">{t('ads.audience.hashNote')}</p>
          {item.canEdit && (
            <div className="ads-inline">
              {item.kind === 'customer_list' && (
                <>
                  <Button icon="refresh" loading={busy} onClick={() => void act('/refresh', 'POST', undefined, 'ads.audience.refreshed')}>
                    {t('ads.audience.refresh')}
                  </Button>
                  <Button loading={busy} onClick={() => void act('', 'PUT', { autoRefresh: !item.autoRefresh }, 'ads.audience.saved')}>
                    {t(item.autoRefresh ? 'ads.audience.autoOff' : 'ads.audience.autoOn')}
                  </Button>
                </>
              )}
              {item.canLookalike && <Button onClick={() => setLookalike(true)}>{t(`ads.audience.makeLookalike.${rules?.kind ?? 'lookalike'}` as MessageKey)}</Button>}
              <Button icon="delete" onClick={() => setRemoving(true)}>
                {t('ads.audience.remove')}
              </Button>
            </div>
          )}
          {item.lookalikes.length > 0 && (
            <p className="ads-muted">
              {t('ads.audience.hasLookalikes', { n: String(item.lookalikes.length) })}{' '}
              <Button variant="link" onClick={() => props.onOpen(item.lookalikes[0]!)}>
                {t('ads.audience.openLookalike')}
              </Button>
            </p>
          )}
          <h3>{t('ads.audience.history')}</h3>
          <ul className="ads-list">
            {item.log.map((entry, index) => (
              <li key={`${entry.at}-${index}`}>
                <div className="ads-inline">
                  <span>{when(entry.at)}</span>
                  <span>{t(`ads.log.${entry.kind}` as MessageKey)}</span>
                  <span className="ads-muted">{t(`ads.log.trigger.${entry.trigger}` as MessageKey)}</span>
                </div>
                {entry.error ? <p className="ads-error">{t(`ads.error.${codePart(entry.error)}` as MessageKey)}</p> : (entry.added > 0 || entry.removed > 0) && <p className="ads-muted">{t('ads.log.counts', { added: n(entry.added), removed: n(entry.removed) })}</p>}
              </li>
            ))}
          </ul>
          {problem && (
            <p role="alert" className="field-error">
              {problem}
            </p>
          )}
        </div>
      )}
      {item && lookalike && rules && (
        <LookalikeModal
          rules={rules}
          country={props.country}
          busy={busy}
          problem={problem}
          onClose={() => setLookalike(false)}
          onMake={async (body) => {
            setBusy(true);
            setProblem(null);
            const result = await api<AudienceDetail>(`/v1/ads/audiences/${item.id}/lookalike`, { method: 'POST', body });
            setBusy(false);
            if (!result.ok) return setProblem(result.problem.fields[0]?.message ?? result.problem.message);
            setLookalike(false);
            toast.show({ tone: 'success', message: t('ads.audience.lookalikeMade') });
            props.onChanged();
            props.onOpen(result.data.id);
          }}
        />
      )}
      <Modal
        open={removing}
        onClose={() => setRemoving(false)}
        title={t('ads.audience.removeTitle')}
        footer={
          <>
            <Button onClick={() => setRemoving(false)}>{t('ads.cancel')}</Button>
            <Button variant="danger" loading={busy} onClick={() => (setRemoving(false), void act('', 'DELETE', undefined, 'ads.audience.removed'))}>
              {t('ads.audience.remove')}
            </Button>
          </>
        }
      >
        <p>{t('ads.audience.removeText')}</p>
      </Modal>
    </SideSheet>
  );
}

type MakeLookalike = { (body: { country: string; percent: number }): Promise<void> };

function LookalikeModal(props: { rules: { kind: string; percents: number[] }; country: string; busy: boolean; problem: string | null; onClose: () => void; onMake: MakeLookalike }) {
  const { t } = useI18n();
  const [country, setCountry] = useState(props.country);
  const [percent, setPercent] = useState(props.rules.percents[0] ?? 1);
  return (
    <Modal
      open
      onClose={props.onClose}
      title={t(`ads.audience.makeLookalike.${props.rules.kind}` as MessageKey)}
      footer={
        <>
          <Button onClick={props.onClose}>{t('ads.cancel')}</Button>
          <Button variant="primary" loading={props.busy} onClick={() => void props.onMake({ country, percent })}>
            {t('ads.audiences.create')}
          </Button>
        </>
      }
    >
      <div className="ads-stack">
        <SelectField
          label={t('ads.audience.country')}
          value={country}
          options={['IN', 'AE'].map((one) => ({ value: one, label: t(`ads.country.${one}` as MessageKey) }))}
          onChange={(event) => setCountry(event.target.value)}
        />
        {props.rules.percents.length > 1 && (
          <SelectField label={t('ads.audience.percent')} value={String(percent)} options={props.rules.percents.map((one) => ({ value: String(one), label: `${one}%` }))} onChange={(event) => setPercent(Number(event.target.value))} />
        )}
        <p className="ads-muted">{t('ads.audience.lookalikeNote')}</p>
        {props.problem && (
          <p role="alert" className="field-error">
            {props.problem}
          </p>
        )}
      </div>
    </Modal>
  );
}
