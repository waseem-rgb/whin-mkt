'use client';

import { Button, buttonClass, Card, SelectField, StatusChip, TextField, Modal, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { AD_PLATFORMS, type AdConnection, CALL_BASES, CALLBACKS, codeKey, HEALTH_TONE, type MissedCallNumber } from '@/lib/ad-leads';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { QualifyingFlow } from '@/lib/site-leads';
import { QualifyingFlowCard } from './qualifying-flow';

type Brand = { id: string; name: string };
export type Shown = { title: string; values: { label: string; value: string }[] };

/** A known error code's words, else the code itself. */
export function useCodeText() {
  const { t } = useI18n();
  return (code: string) => {
    const key = `adleads.code.${codeKey(code)}` as MessageKey;
    const text = t(key);
    return text === key ? code : text;
  };
}

/** The values shown once (secret, verify token, address): copy now, never again. */
export function ShownOnce(props: { shown: Shown | null; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal
      open={props.shown !== null}
      onClose={props.onClose}
      title={props.shown?.title ?? ''}
      footer={
        <Button variant="primary" onClick={props.onClose}>
          {t('adleads.copied')}
        </Button>
      }
    >
      <div className="leads-stack">
        <p>{t('adleads.shownOnce')}</p>
        {props.shown?.values.map((item) => <TextField key={item.label} label={item.label} readOnly value={item.value} dir="ltr" />)}
      </div>
    </Modal>
  );
}

/**
 * M08-06 / M08-08: Settings › Ad lead forms. The brands' Meta / Google / LinkedIn lead form
 * connections with their health, and the missed-call numbers with their latest calls (callers
 * masked for people who may not see contacts). Everyone with campaigns:view reads; Owners change.
 */
export function AdLeadsSettings(props: { connections: AdConnection[]; numbers: MissedCallNumber[]; brands: Brand[]; canEdit: boolean; canTest: boolean; timeZone: string; flow?: QualifyingFlow | null }) {
  const { t } = useI18n();
  return (
    <div className="leads-settings">
      <header className="leads-settings-head">
        <h1>{t('adleads.title')}</h1>
        <p className="muted">{t('adleads.intro')}</p>
        {!props.canEdit && <p className="muted">{t('adleads.readOnly')}</p>}
      </header>
      <Connections initial={props.connections} brands={props.brands} canEdit={props.canEdit} timeZone={props.timeZone} />
      <Numbers initial={props.numbers} brands={props.brands} canEdit={props.canEdit} canTest={props.canTest} timeZone={props.timeZone} />
      {props.flow && <QualifyingFlowCard brands={props.brands} first={props.flow} timeZone={props.timeZone} />}
    </div>
  );
}

function Connections(props: { initial: AdConnection[]; brands: Brand[]; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const codeText = useCodeText();
  const [items, setItems] = useState(props.initial);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ brandId: props.brands[0]?.id ?? '', platform: 'meta', name: '', mode: 'mock', accountRef: '', secret: '' });
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const errors = fieldErrors(problem);

  async function create() {
    setBusy(true);
    setProblem(null);
    const body = { brandId: draft.brandId, platform: draft.platform, name: draft.name, mode: draft.mode, ...(draft.accountRef ? { accountRef: draft.accountRef } : {}), ...(draft.mode === 'live' ? { secret: draft.secret } : {}) };
    const result = await api<AdConnection & { secret: string | null; verifyToken: string | null }>('/v1/ad-leads/connections', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setOpen(false);
    setItems((current) => current.concat(result.data));
    setShown({
      title: t('adleads.connected', { name: result.data.name }),
      values: [
        { label: t('adleads.webhookUrl'), value: result.data.url },
        ...(result.data.secret ? [{ label: t(`adleads.secretLabel.${result.data.platform}` as MessageKey), value: result.data.secret }] : []),
        ...(result.data.verifyToken ? [{ label: t('adleads.verifyToken'), value: result.data.verifyToken }] : []),
      ],
    });
  }

  return (
    <Card title={t('adleads.connections')}>
      <p className="muted">{t('adleads.connectionsHelp')}</p>
      {items.length === 0 ? (
        <p className="muted">{t('adleads.none')}</p>
      ) : (
        <ul className="leads-sources">
          {items.map((item) => (
            <li key={item.id} className="leads-source">
              <div className="leads-source-head">
                <strong>{item.name}</strong>
                <StatusChip tone={HEALTH_TONE[item.health]}>{t(`adleads.health.${item.health}` as MessageKey)}</StatusChip>
                {item.mode === 'mock' && <StatusChip tone="neutral">{t('adleads.mode.mock')}</StatusChip>}
              </div>
              <div className="muted">
                {t(`adleads.platform.${item.platform}` as MessageKey)} · {item.brand.name} · {t('adleads.received', { count: item.received })}
                {item.lastLeadAt && ` · ${t('adleads.lastLead', { at: formatDateTime(t, item.lastLeadAt, props.timeZone) })}`}
              </div>
              {item.lastError && item.health === 'error' && (
                <p className="field-error" role="status">
                  {codeText(item.lastError.code)}
                </p>
              )}
              <div className="leads-source-actions">
                <Link className={buttonClass('outline', 'sm')} href={`/settings/ad-leads/${item.id}`}>
                  {t('adleads.open')}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      {props.canEdit && (
        <Button icon="add" onClick={() => setOpen(true)}>
          {t('adleads.add')}
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('adleads.add')}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('adleads.cancel')}</Button>
            <Button variant="primary" loading={busy} onClick={() => void create()}>
              {t('adleads.connect')}
            </Button>
          </>
        }
      >
        <div className="leads-stack">
          <SelectField label={t('adleads.brand')} required error={errors.brandId} value={draft.brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setDraft({ ...draft, brandId: event.target.value })} />
          <SelectField label={t('adleads.platformLabel')} required error={errors.platform} value={draft.platform} options={AD_PLATFORMS.map((platform) => ({ value: platform, label: t(`adleads.platform.${platform}` as MessageKey) }))} onChange={(event) => setDraft({ ...draft, platform: event.target.value })} />
          <TextField label={t('adleads.name')} required error={errors.name} maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          <TextField label={t(`adleads.account.${draft.platform}` as MessageKey)} error={errors.accountRef} maxLength={80} dir="ltr" value={draft.accountRef} onChange={(event) => setDraft({ ...draft, accountRef: event.target.value })} />
          <SelectField
            label={t('adleads.modeLabel')}
            help={t('adleads.modeHelp')}
            value={draft.mode}
            options={[
              { value: 'mock', label: t('adleads.mode.mock') },
              { value: 'live', label: t('adleads.mode.live') },
            ]}
            onChange={(event) => setDraft({ ...draft, mode: event.target.value })}
          />
          {draft.mode === 'live' && <TextField label={t(`adleads.secretLabel.${draft.platform}` as MessageKey)} required type="password" autoComplete="off" error={errors.secret} value={draft.secret} onChange={(event) => setDraft({ ...draft, secret: event.target.value })} />}
        </div>
      </Modal>
      <ShownOnce shown={shown} onClose={() => setShown(null)} />
    </Card>
  );
}

function Numbers(props: { initial: MissedCallNumber[]; brands: Brand[]; canEdit: boolean; canTest: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const codeText = useCodeText();
  const [items, setItems] = useState(props.initial);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ brandId: props.brands[0]?.id ?? '', name: '', number: '', callback: 'off', basis: 'service_reply_only' });
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const errors = fieldErrors(problem);

  async function reload() {
    const result = await api<{ items: MissedCallNumber[] }>('/v1/missed-calls/numbers');
    if (result.ok) setItems(result.data.items);
  }

  async function create() {
    setBusy('create');
    setProblem(null);
    const result = await api<MissedCallNumber & { secret: string }>('/v1/missed-calls/numbers', { method: 'POST', body: draft });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setOpen(false);
    setShown({ title: t('adleads.numberAdded', { name: result.data.name }), values: [{ label: t('adleads.webhookUrl'), value: result.data.url }, { label: t('adleads.signingSecret'), value: result.data.secret }] });
    await reload();
  }

  async function change(item: MissedCallNumber, body: Record<string, string>) {
    setBusy(`change-${item.id}`);
    const result = await api(`/v1/missed-calls/numbers/${item.id}`, { method: 'PUT', body });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('adleads.saved') });
    await reload();
  }

  async function test(item: MissedCallNumber) {
    setBusy(`test-${item.id}`);
    const result = await api<{ created: number; updated: number }>(`/v1/missed-calls/numbers/${item.id}/test`, { method: 'POST', body: {} });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('adleads.testCallDone') });
    await reload();
  }

  return (
    <Card title={t('adleads.numbers')}>
      <p className="muted">{t('adleads.numbersHelp')}</p>
      {items.length === 0 ? (
        <p className="muted">{t('adleads.noNumbers')}</p>
      ) : (
        <ul className="leads-sources">
          {items.map((item) => (
            <li key={item.id} className="leads-source">
              <div className="leads-source-head">
                <strong>{item.name}</strong>
                <span className="ltr">{item.number}</span>
                <StatusChip tone={item.status === 'active' ? 'success' : 'neutral'}>{t(`adleads.status.${item.status}` as MessageKey)}</StatusChip>
              </div>
              <div className="muted">
                {item.brand.name} · {t('adleads.provider.mock')} · {t('adleads.calls', { count: item.received })}
                {item.lastCallAt && ` · ${t('adleads.lastCall', { at: formatDateTime(t, item.lastCallAt, props.timeZone) })}`}
              </div>
              <div className="leads-grid">
                <SelectField
                  label={t('adleads.basisLabel')}
                  help={t('adleads.basisHelp')}
                  disabled={!props.canEdit || busy !== null}
                  value={item.basis}
                  options={CALL_BASES.map((basis) => ({ value: basis, label: t(`adleads.basis.${codeKey(basis)}` as MessageKey) }))}
                  onChange={(event) => void change(item, { basis: event.target.value })}
                />
                <SelectField
                  label={t('adleads.callbackLabel')}
                  help={t('adleads.callbackHelp')}
                  disabled={!props.canEdit || busy !== null || item.basis === 'none'}
                  value={item.callback}
                  options={CALLBACKS.map((callback) => ({ value: callback, label: t(`adleads.callback.${callback}` as MessageKey) }))}
                  onChange={(event) => void change(item, { callback: event.target.value })}
                />
              </div>
              {item.calls.length > 0 && (
                <table className="leads-calls">
                  <caption className="muted">{t('adleads.latestCalls')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('adleads.col.when')}</th>
                      <th scope="col">{t('adleads.col.from')}</th>
                      <th scope="col">{t('adleads.col.lead')}</th>
                      <th scope="col">{t('adleads.col.callback')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {item.calls.map((call) => (
                      <tr key={call.id}>
                        <td>{formatDateTime(t, call.at, props.timeZone)}</td>
                        <td className="ltr" dir="ltr">
                          {call.from}
                        </td>
                        <td>{call.leadId ? <Link href={`/leads/${call.leadId}`}>{codeText(call.outcome)}</Link> : codeText(call.outcome)}</td>
                        <td>{call.callback ? codeText(`reply_${call.callback}`) : t(`adleads.callback.off`)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {props.canEdit && (
                <div className="leads-source-actions">
                  {props.canTest && (
                    <Button size="sm" disabled={item.status !== 'active'} loading={busy === `test-${item.id}`} onClick={() => void test(item)}>
                      {t('adleads.testCall')}
                    </Button>
                  )}
                  <Button size="sm" loading={busy === `change-${item.id}`} onClick={() => void change(item, { status: item.status === 'active' ? 'paused' : 'active' })}>
                    {item.status === 'active' ? t('adleads.pause') : t('adleads.resume')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {props.canEdit && (
        <Button icon="add" onClick={() => setOpen(true)}>
          {t('adleads.addNumber')}
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('adleads.addNumber')}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('adleads.cancel')}</Button>
            <Button variant="primary" loading={busy === 'create'} onClick={() => void create()}>
              {t('adleads.addNumber')}
            </Button>
          </>
        }
      >
        <div className="leads-stack">
          <SelectField label={t('adleads.brand')} required error={errors.brandId} value={draft.brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setDraft({ ...draft, brandId: event.target.value })} />
          <TextField label={t('adleads.name')} required error={errors.name} maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          <TextField label={t('adleads.number')} help={t('adleads.numberHelp')} required type="tel" dir="ltr" error={errors.number} value={draft.number} onChange={(event) => setDraft({ ...draft, number: event.target.value })} />
          <SelectField label={t('adleads.basisLabel')} help={t('adleads.basisHelp')} value={draft.basis} options={CALL_BASES.map((basis) => ({ value: basis, label: t(`adleads.basis.${codeKey(basis)}` as MessageKey) }))} onChange={(event) => setDraft({ ...draft, basis: event.target.value, callback: event.target.value === 'none' ? 'off' : draft.callback })} />
          <SelectField label={t('adleads.callbackLabel')} help={t('adleads.callbackHelp')} disabled={draft.basis === 'none'} error={errors.callback} value={draft.callback} options={CALLBACKS.map((callback) => ({ value: callback, label: t(`adleads.callback.${callback}` as MessageKey) }))} onChange={(event) => setDraft({ ...draft, callback: event.target.value })} />
        </div>
      </Modal>
      <ShownOnce shown={shown} onClose={() => setShown(null)} />
    </Card>
  );
}
