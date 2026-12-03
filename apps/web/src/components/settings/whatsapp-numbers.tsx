'use client';

import { Button, Card, ConfirmDialog, FactList, type FactItem, SelectField, SideSheet, StatusChip, Stepper, TextField, type Tone, useToast } from '@whinora/whin-ui';
import { type FormEvent, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';

export type Quality = 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN';
export type WhatsAppNumber = {
  id: string;
  brand: { id: string; name: string };
  mode: 'mock' | 'live';
  businessName: string;
  wabaId: string;
  phoneNumberId: string;
  displayPhone: string;
  displayName: string;
  displayNameStatus: 'approved' | 'pending_review' | 'declined' | 'none';
  displayNameReason: string | null;
  quality: Quality;
  messagingLimit: string | null;
  status: 'connected' | 'disconnected';
  isDefault: boolean;
  tokenLast4: string | null;
  health: {
    state: 'healthy' | 'attention' | 'failing';
    issues: string[];
    token: 'valid' | 'invalid' | 'unknown';
    reason: string | null;
    lastCheckedAt: string | null;
    lastWebhookAt: string | null;
  };
  sample: boolean;
  connectedAt: string;
};
type Reply = { id: string; from: string; contactId: string | null; kind: 'text' | 'button' | 'media' | 'other'; text: string | null; mediaType: string | null; keyword: string | null; toNumber: string | null; receivedAt: string };

const HEALTH_TONES: Record<WhatsAppNumber['health']['state'], Tone> = { healthy: 'success', attention: 'warning', failing: 'error' };
const QUALITY_TONES: Record<Quality, Tone> = { GREEN: 'success', YELLOW: 'warning', RED: 'error', UNKNOWN: 'neutral' };
const NAME_TONES: Record<WhatsAppNumber['displayNameStatus'], Tone> = { approved: 'success', pending_review: 'warning', declined: 'error', none: 'neutral' };
const TOKEN_TONES: Record<WhatsAppNumber['health']['token'], Tone> = { valid: 'success', invalid: 'error', unknown: 'neutral' };
const SIMULATIONS = ['quality:GREEN', 'quality:YELLOW', 'quality:RED', 'name:approved', 'name:declined'] as const;
const dash = (text: string) => text.toLowerCase().replace(/_/g, '-');

type Props = { brandId: string; brandName: string; canManage: boolean; devTools: boolean; timeZone: string; onConnected: () => void };

/**
 * Settings › Channels › WhatsApp (M07-01): the brand's WhatsApp numbers with their health — the
 * token, the last webhook, Meta's quality rating, the messaging tier and the display name review —
 * "Check now", the default (sending) number, Disconnect, and "Connect with Meta" (on this computer
 * a mock signup that walks the same steps; nothing is sent to Meta).
 */
export function WhatsAppNumbersCard(props: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const [numbers, setNumbers] = useState<WhatsAppNumber[] | null>(null);
  const [liveSignup, setLiveSignup] = useState(false);
  const [signingUp, setSigningUp] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<WhatsAppNumber | null>(null);
  const [simulation, setSimulation] = useState<Record<string, string>>({});

  async function load() {
    const answer = await api<{ items: WhatsAppNumber[]; liveSignup: boolean }>('/v1/messaging/whatsapp/numbers');
    if (answer.ok) {
      setNumbers(answer.data.items.filter((item) => item.brand.id === props.brandId));
      setLiveSignup(answer.data.liveSignup);
    } else setNumbers([]);
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.brandId]);

  async function act(number: WhatsAppNumber, action: 'check' | 'default' | 'disconnect' | 'simulate', body: Record<string, unknown> = {}) {
    setBusy(`${action}:${number.id}`);
    const answer = await api<WhatsAppNumber>(`/v1/messaging/whatsapp/numbers/${number.id}/${action}`, { method: 'POST', body });
    setBusy(null);
    setRemoving(null);
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message || t('whatsapp.error') });
      return;
    }
    toast.show({ tone: 'success', message: t(`whatsapp.done.${action}` as MessageKey) });
    await load();
    if (action !== 'check' && action !== 'simulate') props.onConnected();
  }

  const connected = (numbers ?? []).filter((number) => number.status === 'connected');
  return (
    <Card
      title={t('whatsapp.numbers.title')}
      icon="phone"
      actions={
        props.canManage ? (
          <Button icon="add" onClick={() => setSigningUp(true)}>
            {t('whatsapp.connect')}
          </Button>
        ) : undefined
      }
    >
      <p className="muted settings-note">{t('whatsapp.numbers.intro')}</p>
      {numbers === null ? (
        <p className="muted settings-note">{t('whatsapp.loading')}</p>
      ) : connected.length === 0 ? (
        <p className="muted settings-note">{t('whatsapp.numbers.none')}</p>
      ) : (
        <ul className="wa-numbers">
          {connected.map((number) => {
            const facts: FactItem[] = [
              { id: 'name', label: t('whatsapp.fact.displayName'), value: <bdi>{number.displayName}</bdi> },
              { id: 'nameStatus', label: t('whatsapp.fact.nameStatus'), value: <StatusChip tone={NAME_TONES[number.displayNameStatus]}>{t(`whatsapp.name.${dash(number.displayNameStatus)}` as MessageKey)}</StatusChip> },
              { id: 'quality', label: t('whatsapp.fact.quality'), value: <StatusChip tone={QUALITY_TONES[number.quality]}>{t(`whatsapp.quality.${dash(number.quality)}` as MessageKey)}</StatusChip> },
              { id: 'tier', label: t('whatsapp.fact.tier'), value: number.messagingLimit ? t(`whatsapp.tier.${dash(number.messagingLimit)}` as MessageKey) : t('whatsapp.notKnown') },
              { id: 'token', label: t('whatsapp.fact.token'), value: <StatusChip tone={TOKEN_TONES[number.health.token]}>{t(`whatsapp.token.${number.health.token}` as MessageKey, { last4: number.tokenLast4 ?? '' })}</StatusChip> },
              { id: 'webhook', label: t('whatsapp.fact.webhook'), value: number.health.lastWebhookAt ? formatDateTime(t, number.health.lastWebhookAt, props.timeZone) : t('whatsapp.never') },
              { id: 'checked', label: t('whatsapp.fact.checked'), value: number.health.lastCheckedAt ? formatDateTime(t, number.health.lastCheckedAt, props.timeZone) : t('whatsapp.never') },
              { id: 'waba', label: t('whatsapp.fact.waba'), value: number.wabaId, ltr: true },
            ];
            return (
              <li key={number.id} className="wa-number" aria-label={number.displayPhone}>
                <div className="wa-number-head">
                  <strong dir="ltr" className="num">
                    {number.displayPhone}
                  </strong>
                  <StatusChip tone={HEALTH_TONES[number.health.state]}>{t(`whatsapp.health.${number.health.state}` as MessageKey)}</StatusChip>
                  {number.isDefault && <StatusChip tone="info" icon="star">{t('whatsapp.default')}</StatusChip>}
                  {number.mode === 'mock' && <StatusChip tone="neutral">{t('whatsapp.mock')}</StatusChip>}
                </div>
                {number.health.issues.length > 0 && (
                  <ul className="channels-reasons">
                    {number.health.issues.map((issue) => (
                      <li key={issue}>{t(`whatsapp.issue.${dash(issue)}` as MessageKey)}</li>
                    ))}
                  </ul>
                )}
                {number.displayNameStatus === 'declined' && number.displayNameReason && (
                  <p className="muted settings-note">
                    {t('whatsapp.nameReason')} <bdi>{number.displayNameReason}</bdi>
                  </p>
                )}
                <FactList facts={facts} />
                {props.canManage && (
                  <div className="settings-actions">
                    <Button size="sm" icon="refresh" loading={busy === `check:${number.id}`} onClick={() => void act(number, 'check')}>
                      {t('whatsapp.checkNow')}
                    </Button>
                    {!number.isDefault && (
                      <Button size="sm" icon="star" loading={busy === `default:${number.id}`} onClick={() => void act(number, 'default')}>
                        {t('whatsapp.makeDefault')}
                      </Button>
                    )}
                    <Button size="sm" variant="tertiary" icon="delete" onClick={() => setRemoving(number)}>
                      {t('whatsapp.disconnect')}
                    </Button>
                  </div>
                )}
                {props.canManage && props.devTools && number.mode === 'mock' && (
                  <div className="settings-actions wa-simulate">
                    <SelectField
                      label={t('whatsapp.simulate.label')}
                      value={simulation[number.id] ?? 'quality:YELLOW'}
                      options={SIMULATIONS.map((value) => ({ value, label: t(`whatsapp.simulate.${value.replace(':', '.').toLowerCase()}` as MessageKey) }))}
                      onChange={(event) => setSimulation({ ...simulation, [number.id]: event.target.value })}
                    />
                    <Button
                      size="sm"
                      variant="tertiary"
                      loading={busy === `simulate:${number.id}`}
                      onClick={() => {
                        const [kind, value] = (simulation[number.id] ?? 'quality:YELLOW').split(':');
                        void act(number, 'simulate', kind === 'quality' ? { kind, quality: value } : { kind, nameStatus: value });
                      }}
                    >
                      {t('whatsapp.simulate.run')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={t('whatsapp.disconnectTitle', { phone: removing?.displayPhone ?? '' })}
        description={t('whatsapp.disconnectText')}
        confirmLabel={t('whatsapp.disconnect')}
        busy={busy?.startsWith('disconnect:')}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && void act(removing, 'disconnect')}
      />
      {signingUp && (
        <SignupSheet
          {...props}
          liveSignup={liveSignup}
          onClose={() => setSigningUp(false)}
          onDone={() => {
            setSigningUp(false);
            toast.show({ tone: 'success', message: t('whatsapp.signup.done') });
            void load();
            props.onConnected();
          }}
        />
      )}
    </Card>
  );
}

/** The mock embedded signup: the business, the number and its display name, the code, done. */
type SignupProps = Props & { liveSignup: boolean; onClose: () => void; onDone: () => void };

function SignupSheet(props: SignupProps) {
  const { t } = useI18n();
  const [step, setStep] = useState(0);
  const [values, setValues] = useState({ businessName: '', phone: '', displayName: props.brandName, code: '' });
  const [signup, setSignup] = useState<{ signupId: string; devCode?: string; phone?: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (field: keyof typeof values, value: string) => setValues({ ...values, [field]: value });

  async function next(event?: FormEvent) {
    event?.preventDefault();
    setProblem(null);
    if (step === 0) {
      if (!values.businessName.trim()) {
        setErrors({ businessName: t('whatsapp.signup.required') });
        return;
      }
      setErrors({});
      setStep(1);
      return;
    }
    setBusy(true);
    if (step === 1) {
      const answer = await api<{ signupId: string; devCode?: string; phone?: string }>('/v1/messaging/whatsapp/signup', {
        method: 'POST',
        body: { brandId: props.brandId, businessName: values.businessName.trim(), phone: values.phone.trim(), displayName: values.displayName.trim() },
      });
      setBusy(false);
      if (!answer.ok) {
        setErrors(fieldErrors(answer.problem));
        if (!answer.problem.fields.length) setProblem(answer.problem.message || t('whatsapp.error'));
        return;
      }
      setErrors({});
      setSignup(answer.data);
      setStep(2);
      return;
    }
    const answer = await api(`/v1/messaging/whatsapp/signup/${signup!.signupId}/verify`, { method: 'POST', body: { code: values.code.trim() } });
    setBusy(false);
    if (!answer.ok) {
      setErrors(fieldErrors(answer.problem));
      setProblem(answer.problem.fields.length ? null : answer.problem.message || t('whatsapp.error'));
      return;
    }
    props.onDone();
  }

  const steps = [
    { id: 'business', label: t('whatsapp.signup.step.business') },
    { id: 'number', label: t('whatsapp.signup.step.number') },
    { id: 'code', label: t('whatsapp.signup.step.code') },
  ];
  return (
    <SideSheet
      open
      dirty={step > 0 || values.businessName !== ''}
      onClose={props.onClose}
      title={t('whatsapp.signup.title', { brand: props.brandName })}
      description={t('whatsapp.signup.intro')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('whatsapp.cancel')}</Button>
          {step > 0 && step < 2 && <Button onClick={() => setStep(step - 1)}>{t('whatsapp.back')}</Button>}
          <Button variant="primary" loading={busy} onClick={() => void next()}>
            {t(step === 2 ? 'whatsapp.signup.verify' : 'whatsapp.signup.next')}
          </Button>
        </>
      )}
    >
      <Stepper label={t('whatsapp.signup.steps')} steps={steps} current={step} />
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void next(event)}>
        {problem && (
          <p className="settings-problem" role="alert">
            {problem}
          </p>
        )}
        {step === 0 && (
          <>
            <p className="muted settings-note">{t(props.liveSignup ? 'whatsapp.signup.liveOn' : 'whatsapp.signup.mockNote')}</p>
            <TextField label={t('whatsapp.signup.business')} help={t('whatsapp.signup.businessHelp')} maxLength={120} value={values.businessName} error={errors.businessName} onChange={(event) => set('businessName', event.target.value)} />
          </>
        )}
        {step === 1 && (
          <>
            <TextField label={t('whatsapp.signup.phone')} help={t('whatsapp.signup.phoneHelp')} dir="ltr" inputMode="tel" value={values.phone} error={errors.phone} onChange={(event) => set('phone', event.target.value)} />
            <TextField label={t('whatsapp.signup.displayName')} help={t('whatsapp.signup.displayNameHelp')} maxLength={120} value={values.displayName} error={errors.displayName} onChange={(event) => set('displayName', event.target.value)} />
          </>
        )}
        {step === 2 && (
          <>
            <p className="muted settings-note">{t('whatsapp.signup.codeSent', { phone: signup?.phone ?? values.phone })}</p>
            {signup?.devCode && (
              <p className="muted settings-note" role="note">
                {t('whatsapp.signup.devCode')} <strong dir="ltr" className="num">{signup.devCode}</strong>
              </p>
            )}
            <TextField label={t('whatsapp.signup.code')} dir="ltr" inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={values.code} error={errors.code} onChange={(event) => set('code', event.target.value)} />
          </>
        )}
      </form>
    </SideSheet>
  );
}

/** Replies that came in on the brand's WhatsApp (kept for the shared inbox, M07-04). */
export function WhatsAppRepliesCard(props: { brandId: string; timeZone: string }) {
  const { t } = useI18n();
  const [replies, setReplies] = useState<Reply[] | null>(null);
  useEffect(() => {
    void api<{ items: Reply[] }>(`/v1/messaging/channels/${props.brandId}/whatsapp/replies`).then((answer) => setReplies(answer.ok ? answer.data.items : []));
  }, [props.brandId]);
  return (
    <Card title={t('whatsapp.replies.title')} icon="comment">
      <p className="muted settings-note">{t('whatsapp.replies.intro')}</p>
      {replies === null ? (
        <p className="muted settings-note">{t('whatsapp.loading')}</p>
      ) : replies.length === 0 ? (
        <p className="muted settings-note">{t('whatsapp.replies.none')}</p>
      ) : (
        <ul className="wa-replies">
          {replies.map((reply) => (
            <li key={reply.id}>
              <span dir="ltr" className="num">
                {reply.from}
              </span>
              <span>{reply.text !== null ? <bdi>{reply.text}</bdi> : t(`whatsapp.replies.kind.${reply.kind}` as MessageKey)}</span>
              {reply.keyword === 'stop' && <StatusChip tone="warning">{t('whatsapp.replies.optedOut')}</StatusChip>}
              <span className="muted">{formatDateTime(t, reply.receivedAt, props.timeZone)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
