'use client';

import { Button, CheckboxField, DataGrid, EmptyState, FactList, Fieldset, Modal, SelectField, SideSheet, StatusChip, useToast } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { ACCOUNT_TONES, codePart, type AccountDetail, type AccountsAnswer, ltr, type Network, NETWORKS, type SocialAccount } from '@/lib/social';

/** Starts the network's consent (our own mock page): new account, or reconnecting one. */
export async function startConnect(body: { brandId: string; network: Network; language?: string; live?: boolean } | { accountId: string }) {
  const result = await api<{ authorizeUrl: string }>('/v1/social/accounts/connect', { method: 'POST', body });
  if (result.ok) window.location.assign(result.data.authorizeUrl);
  return result;
}

/**
 * M12-01: the brands' social accounts. Connect (a brand and a network, then the network's consent
 * page), each account's state (Connected, Access ends soon, Needs reconnect), who may post to it,
 * reconnect and disconnect. Tokens never reach the screen.
 */
/** Accounts whose "connected" toast was shown (module level: survives a remount). */
const toasted = new Set<string>();

export function AccountsPanel(props: { initial: AccountsAnswer; timeZone: string; connected: string | null }) {
  const { t } = useI18n();
  const toast = useToast();
  const [answer, setAnswer] = useState(props.initial);
  const [brandId, setBrandId] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(props.connected);
  const networkName = (network: string) => t(`social.network.${network}` as MessageKey);
  const stateName = (state: string) => t(`social.account.state.${codePart(state)}` as MessageKey);

  async function reload() {
    const result = await api<AccountsAnswer>('/v1/social/accounts');
    if (result.ok) setAnswer(result.data);
  }

  useEffect(() => {
    // Once per account just connected, also when development mode runs effects twice (M12 CW11).
    if (!props.connected || toasted.has(props.connected)) return;
    toasted.add(props.connected);
    toast.show({ tone: 'success', message: t('social.connect.done') });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = brandId ? answer.items.filter((item) => item.brand.id === brandId) : answer.items;
  return (
    <div className="social-stack social-section">
      <div className="social-toolbar">
        <SelectField
          label={t('social.brand')}
          value={brandId}
          options={[{ value: '', label: t('social.allBrands') }, ...answer.brands.map((brand) => ({ value: brand.id, label: brand.name }))]}
          onChange={(event) => setBrandId(event.target.value)}
        />
        {answer.canConnect && answer.brands.length > 0 && (
          <div className="social-toolbar-actions">
            <Button variant="primary" icon="add" onClick={() => setConnecting(true)}>
              {t('social.connect.button')}
            </Button>
          </div>
        )}
      </div>
      <p className="social-muted">{t('social.accounts.note', { days: String(answer.warningDays) })}</p>
      {shown.length === 0 ? (
        <EmptyState title={t('social.accounts.emptyTitle')} text={t(answer.canConnect ? 'social.accounts.emptyText' : 'social.accounts.emptyTextReadOnly')} />
      ) : (
        <DataGrid
          label={t('social.tab.accounts')}
          rows={shown}
          rowKey={(row) => row.id}
          onRowOpen={(row) => setOpenId(row.id)}
          columns={[
            { id: 'account', header: t('social.account.name'), value: (row) => `${row.displayName} · ${ltr(row.handle)}`, render: (row) => <span><bdi>{row.displayName}</bdi> · <bdi dir="ltr">{row.handle}</bdi></span>, mobile: 'title', sortable: true },
            { id: 'network', header: t('social.account.network'), value: (row) => networkName(row.network), mobile: 'subtitle', sortable: true },
            { id: 'brand', header: t('social.brand'), value: (row) => row.brand.name, sortable: true, desktopOnly: true },
            { id: 'language', header: t('social.account.language'), value: (row) => t(`social.language.${row.language}` as MessageKey), desktopOnly: true },
            { id: 'access', header: t('social.account.access'), value: (row) => accessText(row), desktopOnly: true },
            { id: 'state', header: t('social.account.status'), value: (row) => stateName(row.state), render: (row) => <StatusChip tone={ACCOUNT_TONES[row.state]}>{stateName(row.state)}</StatusChip>, mobile: true },
          ]}
        />
      )}
      <ConnectModal open={connecting} onClose={() => setConnecting(false)} answer={answer} brandId={brandId} />
      {openId && <AccountSheet id={openId} timeZone={props.timeZone} onClose={() => setOpenId(null)} onChanged={() => void reload()} />}
    </div>
  );

  function accessText(row: SocialAccount) {
    if (!row.tokenExpiresAt) return '';
    if (row.refreshes) return t('social.account.renews');
    return t('social.account.endsOn', { date: formatDateTime(t, row.tokenExpiresAt, props.timeZone) });
  }
}

function ConnectModal(props: { open: boolean; onClose: () => void; answer: AccountsAnswer; brandId: string }) {
  const { t } = useI18n();
  const [brandId, setBrandId] = useState(props.brandId || props.answer.brands[0]?.id || '');
  const [network, setNetwork] = useState<Network>('instagram');
  const [language, setLanguage] = useState('');
  const [mode, setMode] = useState<'practice' | 'live'>('practice');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const brand = props.answer.brands.find((one) => one.id === brandId);
  const scopes = props.answer.networks.find((one) => one.network === network)?.scopes ?? [];
  // M20-07: a live account, and what would stop it (the API refuses with the reason all the same).
  const live = props.answer.live;
  const liveHints: string[] = [];
  if (mode === 'live' && live) {
    if (live.pilot) liveHints.push(t('social.connect.livePilot'));
    else if (props.answer.networks.find((one) => one.network === network)?.live === false) liveHints.push(t('social.connect.liveNotBuilt'));
    else {
      if (live.networks.find((one) => one.network === network)?.keysPresent === false) liveHints.push(t('social.connect.liveNoKeys'));
      if (!live.liveSending) liveHints.push(t('social.connect.liveOff'));
    }
  }

  async function go() {
    setBusy(true);
    setProblem(null);
    const result = await startConnect({ brandId, network, language: language || brand?.language || 'en', ...(mode === 'live' ? { live: true } : {}) });
    if (!result.ok) {
      setBusy(false);
      setProblem(result.problem.message);
    }
  }

  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={t('social.connect.title')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('social.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!brandId} onClick={() => void go()}>
            {t('social.connect.continue')}
          </Button>
        </>
      }
    >
      <div className="social-stack">
        <SelectField label={t('social.brand')} value={brandId} required options={props.answer.brands.map((one) => ({ value: one.id, label: one.name }))} onChange={(event) => setBrandId(event.target.value)} />
        <SelectField label={t('social.account.network')} value={network} required options={NETWORKS.map((one) => ({ value: one, label: t(`social.network.${one}` as MessageKey) }))} onChange={(event) => setNetwork(event.target.value as Network)} />
        <SelectField
          label={t('social.account.language')}
          help={t('social.connect.languageHelp')}
          value={language}
          options={[{ value: '', label: t('social.connect.brandLanguage') }, ...['en', 'ar', 'hi'].map((one) => ({ value: one, label: t(`social.language.${one}` as MessageKey) }))]}
          onChange={(event) => setLanguage(event.target.value)}
        />
        <div>
          <p>{t('social.connect.scopes')}</p>
          <ul className="social-scopes">
            {scopes.map((scope) => (
              <li key={scope}>
                <bdi dir="ltr">{scope}</bdi>
              </li>
            ))}
          </ul>
        </div>
        {live && (
          <SelectField
            label={t('social.connect.mode')}
            value={mode}
            options={[
              { value: 'practice', label: t('social.connect.mode.practice') },
              { value: 'live', label: t('social.connect.mode.live') },
            ]}
            onChange={(event) => setMode(event.target.value === 'live' ? 'live' : 'practice')}
          />
        )}
        {mode === 'live' ? <p className="social-muted">{t('social.connect.liveNote')}</p> : <p className="social-muted">{t('social.connect.mockNote')}</p>}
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

/** One account: its facts, the people who may post to it, Reconnect and Disconnect. */
function AccountSheet(props: { id: string; timeZone: string; onClose: () => void; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [account, setAccount] = useState<AccountDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [access, setAccess] = useState<'all' | 'listed'>('all');
  const [posters, setPosters] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const when = (iso: string | null) => (iso ? formatDateTime(t, iso, props.timeZone) : '');

  useEffect(() => {
    void api<AccountDetail>(`/v1/social/accounts/${props.id}`).then((result) => {
      if (!result.ok) return setFailed(true);
      setAccount(result.data);
      setAccess(result.data.postAccess);
      setPosters(result.data.posters.map((person) => person.id));
    });
  }, [props.id]);

  const dirty = account !== null && (access !== account.postAccess || posters.slice().sort().join() !== account.posters.map((person) => person.id).sort().join());

  async function save() {
    if (!account) return;
    setBusy(true);
    setProblem(null);
    const result = await api<AccountDetail>(`/v1/social/accounts/${account.id}/access`, { method: 'PUT', body: { postAccess: access, posterIds: access === 'listed' ? posters : [] } });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem.fields[0]?.message ?? result.problem.message);
    toast.show({ tone: 'success', message: t('social.account.saved') });
    props.onChanged();
    props.onClose();
  }

  async function disconnect() {
    if (!account) return;
    setBusy(true);
    const result = await api(`/v1/social/accounts/${account.id}/disconnect`, { method: 'POST' });
    setBusy(false);
    setConfirming(false);
    if (!result.ok) return setProblem(result.problem.message);
    toast.show({ tone: 'success', message: t('social.account.disconnected') });
    props.onChanged();
    props.onClose();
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

  const title = account ? `${account.displayName} · ${t(`social.network.${account.network}` as MessageKey)}` : t('social.account.loading');
  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={title}
      dirty={dirty}
      footer={(requestClose) =>
        account?.canConnect ? (
          <>
            <Button onClick={requestClose}>{t('social.close')}</Button>
            <Button variant="primary" loading={busy} disabled={!dirty} onClick={() => void save()}>
              {t('social.save')}
            </Button>
          </>
        ) : (
          <Button onClick={requestClose}>{t('social.close')}</Button>
        )
      }
    >
      {failed && <p role="alert">{t('social.loadFailed')}</p>}
      {account && (
        <div className="social-stack">
          <FactList
            facts={[
              { id: 'state', label: t('social.account.status'), value: <StatusChip tone={ACCOUNT_TONES[account.state]}>{t(`social.account.state.${codePart(account.state)}` as MessageKey)}</StatusChip> },
              { id: 'handle', label: t('social.account.handle'), value: <bdi dir="ltr">{account.handle}</bdi> },
              { id: 'brand', label: t('social.brand'), value: account.brand.name },
              { id: 'language', label: t('social.account.language'), value: t(`social.language.${account.language}` as MessageKey) },
              { id: 'access', label: t('social.account.access'), value: account.refreshes ? t('social.account.renews') : account.tokenExpiresAt ? t('social.account.endsOn', { date: when(account.tokenExpiresAt) }) : '' },
              { id: 'connected', label: t('social.account.connected'), value: t('social.account.connectedBy', { name: account.connectedBy, date: when(account.connectedAt) }) },
              { id: 'mode', label: t('social.account.mode'), value: t(`social.account.mode.${account.mode}` as MessageKey) },
            ]}
          />
          {account.state === 'needs_reconnect' && <p className="social-consent-banner">{t('social.account.needsReconnectText')}</p>}
          {account.state === 'expiring' && <p className="social-consent-banner">{t('social.account.expiringText')}</p>}
          {account.canConnect ? (
            <>
              <Fieldset legend={t('social.account.whoPosts')} columns={1}>
                <SelectField
                  label={t('social.account.postAccess')}
                  value={access}
                  options={[
                    { value: 'all', label: t('social.account.postAccess.all') },
                    { value: 'listed', label: t('social.account.postAccess.listed') },
                  ]}
                  onChange={(event) => setAccess(event.target.value as 'all' | 'listed')}
                />
                {access === 'listed' &&
                  (account.people.length === 0 ? (
                    <p className="social-muted">{t('social.account.noPeople')}</p>
                  ) : (
                    account.people.map((person) => (
                      <CheckboxField
                        key={person.id}
                        label={`${person.name} (${t(`social.role.${codePart(person.role ?? '')}` as MessageKey)})`}
                        checked={posters.includes(person.id)}
                        onChange={(event) => setPosters((now) => (event.target.checked ? [...now, person.id] : now.filter((id) => id !== person.id)))}
                      />
                    ))
                  ))}
              </Fieldset>
              <div className="social-inline">
                <Button icon="refresh" loading={busy} onClick={() => void reconnect()}>
                  {t('social.account.reconnect')}
                </Button>
                <Button icon="delete" onClick={() => setConfirming(true)}>
                  {t('social.account.disconnect')}
                </Button>
              </div>
            </>
          ) : (
            <p className="social-muted">{account.postAccess === 'all' ? t('social.account.postAccess.all') : t('social.account.postersAre', { names: account.posters.map((person) => person.name).join(', ') })}</p>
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
        title={t('social.account.disconnectTitle')}
        footer={
          <>
            <Button onClick={() => setConfirming(false)}>{t('social.cancel')}</Button>
            <Button variant="danger" loading={busy} onClick={() => void disconnect()}>
              {t('social.account.disconnect')}
            </Button>
          </>
        }
      >
        <p>{t('social.account.disconnectText')}</p>
      </Modal>
    </SideSheet>
  );
}
