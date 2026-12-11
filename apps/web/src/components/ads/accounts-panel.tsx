'use client';

import { Button, DataGrid, EmptyState, FactList, Modal, SelectField, SideSheet, StatusChip, useToast } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { type Grouping, formatMoney, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { ACCOUNT_TONES, type AccountDetail, type AccountsAnswer, type AdAccount, AD_PLATFORMS, type AdPlatform, codePart, SYNC_TONES } from '@/lib/ads';
import { api } from '@/lib/api-client';

/** Starts the platform's consent (our own mock page): a new connection, or reconnecting one. */
export async function startConnect(body: { brandId: string; platform: AdPlatform; live?: boolean } | { accountId: string }) {
  const result = await api<{ authorizeUrl: string }>('/v1/ads/accounts/connect', { method: 'POST', body });
  if (result.ok) window.location.assign(result.data.authorizeUrl);
  return result;
}

/** Accounts whose "connected" toast was shown (module level: survives a remount). */
const toasted = new Set<string>();

/**
 * M13-01: the brands' ad accounts. Connect (brand and platform, the platform's consent page, then
 * the account picker), each account's access and last sync with its error, Sync now, Reconnect and
 * Disconnect. Tokens never reach the screen; spend only with budget:view.
 */
export function AccountsPanel(props: { initial: AccountsAnswer; currency: string; timeZone: string; grouping: Grouping; connected: string | null; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [answer, setAnswer] = useState(props.initial);
  const [brandId, setBrandId] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(props.connected);
  const platformName = (platform: string) => t(`ads.platform.${platform}` as MessageKey);
  const stateName = (state: string) => t(`ads.account.state.${codePart(state)}` as MessageKey);

  async function reload() {
    const result = await api<AccountsAnswer>('/v1/ads/accounts');
    if (result.ok) setAnswer(result.data);
    props.onChanged();
  }

  useEffect(() => {
    if (!props.connected || toasted.has(props.connected)) return;
    toasted.add(props.connected);
    toast.show({ tone: 'success', message: t('ads.connect.done') });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = brandId ? answer.items.filter((item) => item.brand.id === brandId) : answer.items;
  return (
    <div className="ads-stack ads-section">
      <div className="ads-toolbar">
        <SelectField
          label={t('ads.brand')}
          value={brandId}
          options={[{ value: '', label: t('ads.allBrands') }, ...answer.brands.map((brand) => ({ value: brand.id, label: brand.name }))]}
          onChange={(event) => setBrandId(event.target.value)}
        />
        {answer.canConnect && answer.brands.length > 0 && (
          <div className="ads-toolbar-actions">
            <Button variant="primary" icon="add" onClick={() => setConnecting(true)}>
              {t('ads.connect.button')}
            </Button>
          </div>
        )}
      </div>
      <p className="ads-muted">{t('ads.accounts.note')}</p>
      {shown.length === 0 ? (
        <EmptyState title={t('ads.accounts.emptyTitle')} text={t(answer.canConnect ? 'ads.accounts.emptyText' : 'ads.accounts.emptyTextReadOnly')} />
      ) : (
        <DataGrid
          label={t('ads.tab.accounts')}
          rows={shown}
          rowKey={(row) => row.id}
          onRowOpen={(row) => setOpenId(row.id)}
          columns={[
            { id: 'account', header: t('ads.account.name'), value: (row) => row.name, render: (row) => <bdi>{row.name}</bdi>, mobile: 'title', sortable: true },
            { id: 'platform', header: t('ads.account.platform'), value: (row) => platformName(row.platform), mobile: 'subtitle', sortable: true },
            { id: 'brand', header: t('ads.brand'), value: (row) => row.brand.name, sortable: true, desktopOnly: true },
            { id: 'sync', header: t('ads.account.lastSync'), value: (row) => syncText(row), render: (row) => <SyncCell row={row} />, mobile: true },
            ...(answer.canSeeSpend
              ? [{ id: 'spend', header: t('ads.account.spend30'), value: (row: AdAccount) => Number(row.spend30 ?? 0), render: (row: AdAccount) => <span className="ads-number">{row.spend30 === null ? '' : formatMoney(row.spend30, row.currency, props.grouping)}</span>, desktopOnly: true, sortable: true }]
              : []),
            { id: 'state', header: t('ads.account.status'), value: (row) => stateName(row.state), render: (row) => <StatusChip tone={ACCOUNT_TONES[row.state]}>{stateName(row.state)}</StatusChip>, mobile: true },
          ]}
        />
      )}
      <ConnectModal open={connecting} onClose={() => setConnecting(false)} answer={answer} brandId={brandId} />
      {openId && <AccountSheet id={openId} currency={props.currency} timeZone={props.timeZone} grouping={props.grouping} onClose={() => setOpenId(null)} onChanged={() => void reload()} />}
    </div>
  );

  function syncText(row: AdAccount) {
    if (row.sync.status === 'never') return t('ads.sync.never');
    return row.sync.status === 'failed' ? t(`ads.error.${codePart(row.sync.error ?? 'temporary')}` as MessageKey) : row.sync.lastSyncAt ? formatDateTime(t, row.sync.lastSyncAt, props.timeZone) : '';
  }

  function SyncCell(cell: { row: AdAccount }) {
    const row = cell.row;
    if (row.sync.status === 'failed')
      return (
        <span className="ads-stack">
          <StatusChip tone="error">{t('ads.sync.status.failed')}</StatusChip>
          <span className="ads-error">{t(`ads.error.${codePart(row.sync.error ?? 'temporary')}` as MessageKey)}</span>
        </span>
      );
    return (
      <span className="ads-stack">
        <span>{syncText(row)}</span>
        {row.sync.warnings.length > 0 && <span className="ads-muted">{row.sync.warnings.map((code) => t(`ads.warning.${codePart(code)}` as MessageKey)).join(' · ')}</span>}
      </span>
    );
  }
}

function ConnectModal(props: { open: boolean; onClose: () => void; answer: AccountsAnswer; brandId: string }) {
  const { t } = useI18n();
  const [brandId, setBrandId] = useState(props.brandId || props.answer.brands[0]?.id || '');
  const [platform, setPlatform] = useState<AdPlatform>('google');
  const [mode, setMode] = useState<'practice' | 'live'>('practice');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const info = props.answer.platforms.find((one) => one.platform === platform);
  // M20-08: a live account and what would stop it (the API refuses with the reason all the same).
  const live = props.answer.live;
  const liveHints: string[] = [];
  if (mode === 'live' && live) {
    if (live.pilot) liveHints.push(t('ads.connect.livePilot'));
    else {
      if (live.platforms.find((one) => one.platform === platform)?.keysPresent === false) liveHints.push(t('ads.connect.liveNoKeys'));
      if (!live.liveSending) liveHints.push(t('ads.connect.liveOff'));
    }
  }

  async function go() {
    setBusy(true);
    setProblem(null);
    const result = await startConnect({ brandId, platform, ...(mode === 'live' ? { live: true } : {}) });
    if (!result.ok) {
      setBusy(false);
      setProblem(result.problem.message);
    }
  }

  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={t('ads.connect.title')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('ads.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!brandId} onClick={() => void go()}>
            {t('ads.connect.continue')}
          </Button>
        </>
      }
    >
      <div className="ads-stack">
        <SelectField label={t('ads.brand')} value={brandId} required options={props.answer.brands.map((one) => ({ value: one.id, label: one.name }))} onChange={(event) => setBrandId(event.target.value)} />
        <SelectField label={t('ads.account.platform')} value={platform} required options={AD_PLATFORMS.map((one) => ({ value: one, label: t(`ads.platform.${one}` as MessageKey) }))} onChange={(event) => setPlatform(event.target.value as AdPlatform)} />
        <div>
          <p>{t('ads.connect.scopes')}</p>
          <ul className="ads-scopes">
            {(info?.scopes ?? []).map((scope) => (
              <li key={scope}>
                <bdi dir="ltr">{scope}</bdi>
              </li>
            ))}
          </ul>
        </div>
        <p className="ads-muted">{t(info?.refreshes ? 'ads.connect.renews' : 'ads.connect.ends', { days: String(props.answer.warningDays) })}</p>
        {live && (
          <SelectField
            label={t('ads.connect.mode')}
            value={mode}
            options={[
              { value: 'practice', label: t('ads.connect.mode.practice') },
              { value: 'live', label: t('ads.connect.mode.live') },
            ]}
            onChange={(event) => setMode(event.target.value === 'live' ? 'live' : 'practice')}
          />
        )}
        {mode === 'live' ? <p className="ads-muted">{t('ads.connect.liveNote')}</p> : <p className="ads-muted">{t('ads.connect.mockNote')}</p>}
        {liveHints.map((hint) => (
          <p key={hint} className="field-error">
            {hint}
          </p>
        ))}
        {problem && (
          <p role="alert" className="field-error">
            {problem}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** One account: its facts, its last syncs (with their errors), Sync now, Reconnect, Disconnect. */
function AccountSheet(props: { id: string; currency: string; timeZone: string; grouping: Grouping; onClose: () => void; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [account, setAccount] = useState<AccountDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const when = (iso: string | null) => (iso ? formatDateTime(t, iso, props.timeZone) : '');
  const day = (value: string | null) => (value ? formatDate(t, value, 'UTC') : '');

  useEffect(() => {
    void api<AccountDetail>(`/v1/ads/accounts/${props.id}`).then((result) => (result.ok ? setAccount(result.data) : setFailed(true)));
  }, [props.id]);

  async function syncNow() {
    if (!account) return;
    setBusy(true);
    setProblem(null);
    const result = await api<AccountDetail>(`/v1/ads/accounts/${account.id}/sync`, { method: 'POST' });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem.message);
    setAccount(result.data);
    toast.show({ tone: result.data.sync.status === 'ok' ? 'success' : 'error', message: t(result.data.sync.status === 'ok' ? 'ads.sync.done' : 'ads.sync.failedToast') });
    props.onChanged();
  }

  async function reconnect() {
    if (!account) return;
    setBusy(true);
    const result = await startConnect({ accountId: account.id });
    if (!result.ok) {
      setBusy(false);
      setProblem(result.problem.message);
    }
  }

  async function disconnect() {
    if (!account) return;
    setBusy(true);
    const result = await api(`/v1/ads/accounts/${account.id}/disconnect`, { method: 'POST' });
    setBusy(false);
    setConfirming(false);
    if (!result.ok) return setProblem(result.problem.message);
    toast.show({ tone: 'success', message: t('ads.account.disconnected') });
    props.onChanged();
    props.onClose();
  }

  const title = account ? `${account.name} · ${t(`ads.platform.${account.platform}` as MessageKey)}` : t('ads.loading');
  return (
    <SideSheet open onClose={props.onClose} title={title} footer={(requestClose) => <Button onClick={requestClose}>{t('ads.close')}</Button>}>
      {failed && <p role="alert">{t('ads.loadFailed')}</p>}
      {account && (
        <div className="ads-stack">
          <FactList
            facts={[
              { id: 'state', label: t('ads.account.status'), value: <StatusChip tone={ACCOUNT_TONES[account.state]}>{t(`ads.account.state.${codePart(account.state)}` as MessageKey)}</StatusChip> },
              { id: 'id', label: t('ads.account.externalId'), value: <bdi dir="ltr" className="ads-code">{account.externalId}</bdi> },
              { id: 'brand', label: t('ads.brand'), value: account.brand.name },
              { id: 'currency', label: t('ads.account.currency'), value: account.currency },
              { id: 'access', label: t('ads.account.access'), value: account.refreshes ? t('ads.account.renews') : account.tokenExpiresAt ? t('ads.account.endsOn', { date: when(account.tokenExpiresAt) }) : '' },
              { id: 'sync', label: t('ads.account.lastSync'), value: <StatusChip tone={SYNC_TONES[account.sync.status]}>{t(`ads.sync.status.${account.sync.status}` as MessageKey)}</StatusChip> },
              ...(account.spend30 !== null ? [{ id: 'spend', label: t('ads.account.spend30'), value: <span className="ads-number">{formatMoney(account.spend30, account.currency, props.grouping)}</span> }] : []),
              { id: 'connected', label: t('ads.account.connected'), value: t('ads.account.connectedBy', { name: account.connectedBy, date: when(account.connectedAt) }) },
              { id: 'mode', label: t('ads.account.mode'), value: t(`ads.account.mode.${account.mode}` as MessageKey) },
            ]}
          />
          {account.state === 'needs_reconnect' && <p className="ads-banner">{t('ads.account.needsReconnectText')}</p>}
          {account.state === 'expiring' && <p className="ads-banner">{t('ads.account.expiringText')}</p>}
          {account.sync.status === 'failed' && (
            <p className="ads-banner" role="status">
              {t('ads.account.syncFailedText', { error: t(`ads.error.${codePart(account.sync.error ?? 'temporary')}` as MessageKey) })}
            </p>
          )}
          {account.sync.warnings.map((code) => (
            <p key={code} className="ads-muted">
              {t(`ads.warning.${codePart(code)}.long` as MessageKey, { currency: props.currency })}
            </p>
          ))}
          {(account.leftOutBy ?? []).length > 0 && (
            <section className="ads-stack" aria-label={t('ads.account.leftOutBy')}>
              <h3 className="h3">{t('ads.account.leftOutBy')}</h3>
              <ul className="ads-list">
                {account.leftOutBy!.map((entry) => (
                  <li key={entry.id}>
                    {t(`ads.account.leftOutBy.${entry.why}` as MessageKey, {
                      date: day(entry.date),
                      vendor: entry.vendor,
                      amount: entry.amount === null ? '' : formatMoney(entry.amount, entry.currency, props.grouping),
                      months: entry.months.join(', '),
                    })}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {account.canConnect && (
            <div className="ads-inline">
              {account.status === 'connected' && (
                <Button icon="refresh" loading={busy} onClick={() => void syncNow()}>
                  {t('ads.sync.now')}
                </Button>
              )}
              <Button loading={busy} onClick={() => void reconnect()}>
                {t('ads.account.reconnect')}
              </Button>
              <Button icon="delete" onClick={() => setConfirming(true)}>
                {t('ads.account.disconnect')}
              </Button>
            </div>
          )}
          <h3>{t('ads.runs.title')}</h3>
          {account.runs.length === 0 ? (
            <p className="ads-muted">{t('ads.runs.empty')}</p>
          ) : (
            <ul className="ads-list">
              {account.runs.map((run) => (
                <li key={run.id}>
                  <div className="ads-inline">
                    <StatusChip tone={run.status === 'ok' ? 'success' : 'error'}>{t(`ads.sync.status.${run.status}` as MessageKey)}</StatusChip>
                    <span>{when(run.at)}</span>
                    <span className="ads-muted">{t(`ads.runs.trigger.${run.trigger}` as MessageKey)}</span>
                  </div>
                  {run.status === 'failed' ? (
                    <p className="ads-error">{t(`ads.error.${codePart(run.error ?? 'temporary')}` as MessageKey)}</p>
                  ) : (
                    <p className="ads-muted">
                      {t('ads.runs.summary', { from: day(run.from), to: day(run.to), campaigns: formatNumber(run.campaigns, props.grouping), posted: formatNumber(run.spendPosted, props.grouping) })}
                      {run.notPosted > 0 && ` · ${t('ads.runs.notPosted', { n: formatNumber(run.notPosted, props.grouping) })}`}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
          {problem && (
            <p role="alert" className="field-error">
              {problem}
            </p>
          )}
        </div>
      )}
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('ads.account.disconnectTitle')}
        footer={
          <>
            <Button onClick={() => setConfirming(false)}>{t('ads.cancel')}</Button>
            <Button variant="danger" loading={busy} onClick={() => void disconnect()}>
              {t('ads.account.disconnect')}
            </Button>
          </>
        }
      >
        <p>{t('ads.account.disconnectText')}</p>
      </Modal>
    </SideSheet>
  );
}
