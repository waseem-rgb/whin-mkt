'use client';

import {
  Button,
  Card,
  CheckboxField,
  FactList,
  Fieldset,
  SegmentedControl,
  SelectField,
  StatusChip,
  TextAreaField,
  TextField,
  TimeField,
  type Tone,
} from '@whinora/whin-ui';
import { type FormEvent, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';

// M00 system test (R3 #7): Settings → Country packs. Each pack's laws, sending windows, sender
// rules and holidays (read only, straight from the country-pack engine), and "Check a message",
// which asks the engine (POST /v1/country-packs/check) whether a planned message may go out.
// No rule is written here: everything shown comes from the pack or the engine's answer.

type LocalText = { en: string; ar: string; hi: string };
export type PackSummary = { code: string; name: LocalText; currency: string; timeZone: string; languages: string[] };
export type Pack = PackSummary & {
  tax: { label: string; note: string };
  laws: Array<{ id: string; name: string; notes: string; source: { name: string }; inForceFrom?: string; phases?: Array<{ from: string; description: string }>; pending?: boolean }>;
  jurisdictions: Array<{ code: string; name: LocalText }>;
  quietHours: Record<string, { start: string; end: string; timeZone?: string; note?: string }>;
  channels: Partial<Record<Channel, Record<string, unknown>>>;
  holidays: Array<{ id: string; name: LocalText; dates: Array<{ year: number; start: string; end?: string; approximate: boolean }>; note?: string }>;
};
type Outcome = 'pass' | 'warn' | 'block';
type CheckAnswer = { outcome: Outcome; reasons: Array<{ rule: string; outcome: 'warn' | 'block'; code: string; message: string }> };

const CHANNELS = ['email', 'sms', 'whatsapp', 'push'] as const;
type Channel = (typeof CHANNELS)[number];
/** The engine's default categories per channel; a pack may list its own (India's SMS). */
const DEFAULT_CATEGORIES: Record<Channel, string[]> = {
  email: ['promotional', 'transactional', 'service'],
  sms: ['promotional', 'transactional', 'service'],
  push: ['promotional', 'transactional', 'service'],
  whatsapp: ['marketing', 'utility', 'authentication', 'service'],
};
const ZONES = ['Asia/Dubai', 'Asia/Kolkata', 'Europe/London', 'Asia/Singapore', 'UTC'];
const TONES: Record<Outcome, Tone> = { pass: 'success', warn: 'warning', block: 'error' };

/** M02-02: a message to check, filled in by a WHIN AI button. */
export type CheckPrefill = { channel?: string; category?: string; text?: string };

export function CountryPacks(props: { packs: Pack[]; canCheck: boolean; initialCode: string; prefill?: CheckPrefill }) {
  const { t, locale } = useI18n();
  const [code, setCode] = useState(props.initialCode);
  const pack = props.packs.find((item) => item.code === code) ?? props.packs[0]!;
  const local = (text: LocalText) => text[locale] ?? text.en;
  const day = (iso: string) => formatDate(t, `${iso}T12:00:00Z`, 'UTC');

  return (
    <div className="settings-stack">
      <p className="muted settings-note">{t('countryPacks.intro')}</p>
      <SegmentedControl
        label={t('countryPacks.pick')}
        value={code}
        options={props.packs.map((item) => ({ value: item.code, label: local(item.name) }))}
        onChange={setCode}
      />
      <Card title={t('countryPacks.overview')} icon="settings">
        <FactList
          facts={[
            { id: 'currency', label: t('countryPacks.currency'), value: pack.currency, ltr: true },
            { id: 'zone', label: t('countryPacks.timeZone'), value: pack.timeZone, ltr: true },
            { id: 'languages', label: t('countryPacks.languages'), value: pack.languages.map((language) => t(`countryPacks.language.${language}` as MessageKey)).join(' · ') },
            { id: 'tax', label: t('countryPacks.tax'), value: pack.tax.label, ltr: true },
            { id: 'jurisdictions', label: t('countryPacks.jurisdictions'), value: pack.jurisdictions.map((item) => local(item.name)).join(' · ') },
          ]}
        />
      </Card>
      <Card title={t('countryPacks.windows')} icon="clock">
        <ul className="pack-list">
          {Object.entries(pack.quietHours).map(([category, window]) => (
            <li key={category}>
              <strong>
                {t('countryPacks.window', {
                  category: t(`countryPacks.category.${category}` as MessageKey),
                  // The time range always reads left to right, also inside Arabic (LRI … PDI).
                  start: `\u2066${window.start}`,
                  end: `${window.end}\u2069`,
                  zone: window.timeZone ?? pack.timeZone,
                })}
              </strong>
              {window.note && <p className="muted" lang="en" dir="ltr">{window.note}</p>}
            </li>
          ))}
        </ul>
      </Card>
      <Card title={t('countryPacks.senderRules')} icon="inbox">
        <ul className="pack-list">
          {CHANNELS.filter((channel) => pack.channels[channel]).map((channel) => (
            <li key={channel}>
              <strong>{t(`countryPacks.channel.${channel}`)}</strong>
              {senderNotes(pack.channels[channel]!).map((note) => (
                <p key={note} className="muted" lang="en" dir="ltr">
                  {note}
                </p>
              ))}
            </li>
          ))}
        </ul>
      </Card>
      <Card title={t('countryPacks.laws')} icon="audit-log">
        <p className="muted small">{t('countryPacks.dataNote')}</p>
        <ul className="pack-list">
          {pack.laws.map((law) => (
            <li key={law.id}>
              <strong lang="en" dir="ltr">{law.name}</strong>
              <p lang="en" dir="ltr">{law.notes}</p>
              <p className="muted small">
                {t('countryPacks.lawSource', { source: law.source.name })}
                {law.inForceFrom && <> · {t('countryPacks.inForce', { date: day(law.inForceFrom) })}</>}
              </p>
              {law.phases?.map((phase) => (
                <p key={phase.from} className="muted small">
                  {t('countryPacks.phase', { date: day(phase.from), text: phase.description })}
                </p>
              ))}
              {law.pending && <StatusChip tone="warning">{t('countryPacks.pending')}</StatusChip>}
            </li>
          ))}
        </ul>
      </Card>
      <Card title={t('countryPacks.holidays')} icon="calendar">
        <ul className="pack-list">
          {pack.holidays.map((holiday) => (
            <li key={holiday.id}>
              <strong>{local(holiday.name)}</strong>
              {holiday.dates.map((date) => (
                <p key={`${date.year}-${date.start}`} className="pack-date">
                  <span className="num">{date.end ? `${day(date.start)} – ${day(date.end)}` : day(date.start)}</span>
                  <StatusChip tone={date.approximate ? 'neutral' : 'success'}>
                    {date.approximate ? t('countryPacks.approximate') : t('countryPacks.confirmed')}
                  </StatusChip>
                </p>
              ))}
            </li>
          ))}
        </ul>
      </Card>
      {props.canCheck ? (
        <div id="check">
          <CheckMessage key={pack.code} pack={pack} packs={props.packs} prefill={pack.code === props.initialCode ? props.prefill : undefined} />
        </div>
      ) : (
        <p className="muted settings-note">{t('countryPacks.check.readOnly')}</p>
      )}
    </div>
  );
}

/** The plain-words notes of a channel's sender rules (the pack's own `note` texts). */
function senderNotes(rules: Record<string, unknown>): string[] {
  const notes: string[] = [];
  for (const value of Object.values(rules)) {
    if (value && typeof value === 'object' && typeof (value as { note?: unknown }).note === 'string') notes.push((value as { note: string }).note);
  }
  if (typeof rules.note === 'string') notes.push(rules.note);
  return notes;
}

/** "+04:00" for Asia/Dubai on that day. */
function offsetOf(timeZone: string, date: string): string {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${date}T12:00:00Z`))
    .find((part) => part.type === 'timeZoneName')?.value;
  const offset = name?.replace('GMT', '') ?? '';
  return offset === '' ? '+00:00' : offset;
}

type Draft = {
  channel: Channel;
  category: string;
  text: string;
  language: string;
  date: string;
  time: string;
  consent: 'given' | 'withdrawn' | 'none';
  dnd: 'no' | 'yes' | 'unknown';
  recipientZone: string;
  senderId: string;
  dltEntityId: string;
  dltHeaderId: string;
  dltTemplateId: string;
  unsubscribe: boolean;
  templateCategory: string;
  optOutButton: boolean;
  companyCountry: string;
  jurisdiction: string;
};

function CheckMessage(props: { pack: Pack; packs: Pack[]; prefill?: CheckPrefill }) {
  const { t, locale } = useI18n();
  const { pack } = props;
  const filled = props.prefill ?? {};
  const channel: Channel = (CHANNELS as readonly string[]).includes(filled.channel ?? '') ? (filled.channel as Channel) : 'sms';
  const [draft, setDraft] = useState<Draft>({
    channel,
    category: filled.category && /^[a-z_]{3,30}$/.test(filled.category) ? filled.category : channel === 'whatsapp' ? 'marketing' : 'promotional',
    text: (filled.text ?? '').slice(0, 1000),
    language: pack.languages[0] ?? 'en',
    date: '',
    time: '',
    consent: 'given',
    dnd: 'no',
    recipientZone: '',
    senderId: '',
    dltEntityId: '',
    dltHeaderId: '',
    dltTemplateId: '',
    unsubscribe: true,
    templateCategory: 'marketing',
    optOutButton: true,
    companyCountry: pack.code,
    jurisdiction: pack.jurisdictions[0]?.code ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<CheckAnswer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));

  const channelRules = pack.channels[draft.channel] ?? {};
  const categories = Array.isArray(channelRules.categories) ? (channelRules.categories as string[]) : DEFAULT_CATEGORIES[draft.channel];
  /** The DLT boxes only where the pack's SMS rules ask for registration (India). */
  const needsDlt = draft.channel === 'sms' && Boolean((pack.channels.sms ?? {}).registration);
  const companyPack = props.packs.find((item) => item.code === draft.companyCountry);
  const local = (text: LocalText) => text[locale] ?? text.en;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    const sender: Record<string, unknown> = {};
    if (draft.channel === 'sms') {
      if (draft.senderId.trim()) sender.smsSenderId = draft.senderId.trim();
      if (needsDlt) {
        if (draft.dltEntityId.trim()) sender.dltEntityId = draft.dltEntityId.trim();
        if (draft.dltHeaderId.trim()) sender.dltHeaderId = draft.dltHeaderId.trim();
        if (draft.dltTemplateId.trim()) sender.dltTemplateId = draft.dltTemplateId.trim();
      }
    }
    if (draft.channel === 'email') sender.hasUnsubscribeLink = draft.unsubscribe;
    if (draft.channel === 'whatsapp') {
      sender.whatsappTemplateCategory = draft.templateCategory;
      sender.hasOptOutButton = draft.optOutButton;
    }
    const send = {
      channel: draft.channel,
      category: draft.category,
      ...(draft.date && draft.time ? { scheduledAt: `${draft.date}T${draft.time}:00${offsetOf(pack.timeZone, draft.date)}` } : {}),
      recipient: {
        country: pack.code,
        ...(draft.recipientZone ? { timeZone: draft.recipientZone } : {}),
        ...(draft.consent === 'none' ? {} : { consents: [{ purpose: 'marketing', status: draft.consent }] }),
        ...(draft.dnd === 'unknown' ? {} : { dndRegistered: draft.dnd === 'yes' }),
      },
      sender,
      ...(draft.text.trim() ? { content: { text: draft.text, language: draft.language } } : {}),
      company: {
        country: draft.companyCountry,
        ...(draft.companyCountry === pack.code && pack.jurisdictions.length > 1 && draft.jurisdiction ? { jurisdiction: draft.jurisdiction } : {}),
      },
    };
    const result = await api<CheckAnswer>('/v1/country-packs/check', { method: 'POST', body: { send } });
    setBusy(false);
    if (!result.ok) {
      setAnswer(null);
      setErrors(Object.fromEntries(Object.entries(fieldErrors(result.problem)).map(([field, message]) => [field.replace(/^send\./, ''), message])));
      setProblem(result.problem.message || t('countryPacks.check.failed'));
      return;
    }
    setErrors({});
    setAnswer(result.data);
  }

  const option = (value: string, label: string) => ({ value, label });
  return (
    <Card title={t('countryPacks.check.title')} icon="search">
      <form className="settings-form" noValidate onSubmit={submit}>
        <p className="settings-note">{t('countryPacks.check.intro', { country: local(pack.name) })}</p>
        <Fieldset legend={t('countryPacks.check.message')}>
          <SelectField
            label={t('countryPacks.check.channel')}
            value={draft.channel}
            error={errors.channel}
            options={CHANNELS.map((channel) => option(channel, t(`countryPacks.channel.${channel}`)))}
            onChange={(event) => {
              const channel = event.target.value as Channel;
              const next = Array.isArray(pack.channels[channel]?.categories) ? (pack.channels[channel]!.categories as string[]) : DEFAULT_CATEGORIES[channel];
              setDraft((current) => ({ ...current, channel, category: next[0]! }));
            }}
          />
          <SelectField
            label={t('countryPacks.check.category')}
            value={draft.category}
            error={errors.category}
            options={categories.map((category) => option(category, t(`countryPacks.category.${category}` as MessageKey)))}
            onChange={(event) => set('category', event.target.value)}
          />
          <TextField label={t('countryPacks.check.date')} type="date" value={draft.date} error={errors.scheduledAt} onChange={(event) => set('date', event.target.value)} />
          <TimeField label={t('countryPacks.check.time', { zone: pack.timeZone })} value={draft.time} onChange={(event) => set('time', event.target.value)} />
          <TextAreaField wide label={t('countryPacks.check.text')} value={draft.text} rows={3} onChange={(event) => set('text', event.target.value)} />
          <SelectField
            label={t('countryPacks.check.language')}
            value={draft.language}
            options={['en', 'ar', 'hi'].map((language) => option(language, t(`countryPacks.language.${language}` as MessageKey)))}
            onChange={(event) => set('language', event.target.value)}
          />
        </Fieldset>
        <Fieldset legend={t('countryPacks.check.recipient')}>
          <SelectField
            label={t('countryPacks.check.consent')}
            value={draft.consent}
            options={[
              option('given', t('countryPacks.check.consentGiven')),
              option('withdrawn', t('countryPacks.check.consentWithdrawn')),
              option('none', t('countryPacks.check.consentNone')),
            ]}
            onChange={(event) => set('consent', event.target.value as Draft['consent'])}
          />
          <SelectField
            label={t('countryPacks.check.dnd')}
            value={draft.dnd}
            options={[option('no', t('countryPacks.check.dndNo')), option('yes', t('countryPacks.check.dndYes')), option('unknown', t('countryPacks.check.dndUnknown'))]}
            onChange={(event) => set('dnd', event.target.value as Draft['dnd'])}
          />
          <SelectField
            label={t('countryPacks.check.recipientZone')}
            value={draft.recipientZone}
            options={[option('', t('countryPacks.check.sameZone')), ...ZONES.map((zone) => option(zone, zone))]}
            onChange={(event) => set('recipientZone', event.target.value)}
          />
        </Fieldset>
        <Fieldset legend={t('countryPacks.check.sender')}>
          {draft.channel === 'sms' && (
            <TextField label={t('countryPacks.check.senderId')} value={draft.senderId} error={errors['sender.smsSenderId']} onChange={(event) => set('senderId', event.target.value)} />
          )}
          {needsDlt && (
            <>
              <TextField label={t('countryPacks.check.dltEntity')} value={draft.dltEntityId} onChange={(event) => set('dltEntityId', event.target.value)} />
              <TextField label={t('countryPacks.check.dltHeader')} value={draft.dltHeaderId} onChange={(event) => set('dltHeaderId', event.target.value)} />
              <TextField label={t('countryPacks.check.dltTemplate')} value={draft.dltTemplateId} onChange={(event) => set('dltTemplateId', event.target.value)} />
            </>
          )}
          {draft.channel === 'email' && (
            <CheckboxField label={t('countryPacks.check.unsubscribe')} checked={draft.unsubscribe} onChange={(event) => set('unsubscribe', event.target.checked)} />
          )}
          {draft.channel === 'whatsapp' && (
            <>
              <SelectField
                label={t('countryPacks.check.templateCategory')}
                value={draft.templateCategory}
                options={DEFAULT_CATEGORIES.whatsapp.map((category) => option(category, t(`countryPacks.category.${category}` as MessageKey)))}
                onChange={(event) => set('templateCategory', event.target.value)}
              />
              <CheckboxField label={t('countryPacks.check.optOutButton')} checked={draft.optOutButton} onChange={(event) => set('optOutButton', event.target.checked)} />
            </>
          )}
          <SelectField
            label={t('countryPacks.check.companyCountry')}
            value={draft.companyCountry}
            options={props.packs.map((item) => option(item.code, local(item.name)))}
            onChange={(event) => set('companyCountry', event.target.value)}
          />
          {companyPack && companyPack.code === pack.code && pack.jurisdictions.length > 1 && (
            <SelectField
              label={t('countryPacks.check.jurisdiction')}
              value={draft.jurisdiction}
              options={pack.jurisdictions.map((item) => option(item.code, local(item.name)))}
              onChange={(event) => set('jurisdiction', event.target.value)}
            />
          )}
        </Fieldset>
        <div className="settings-actions">
          <Button type="submit" variant="primary" disabled={busy}>
            {t('countryPacks.check.submit')}
          </Button>
        </div>
      </form>
      {problem && (
        <p className="pack-problem" role="alert">
          {problem}
        </p>
      )}
      {answer && (
        <section className="pack-result" aria-live="polite" aria-label={t('countryPacks.check.result')}>
          <h3 className="h3">
            {t('countryPacks.check.result')}: <StatusChip tone={TONES[answer.outcome]}>{t(`countryPacks.check.${answer.outcome}`)}</StatusChip>
          </h3>
          {answer.reasons.length === 0 ? (
            <p>{t('countryPacks.check.noReasons')}</p>
          ) : (
            <ul className="pack-list">
              {answer.reasons.map((reason) => (
                <li key={`${reason.rule}-${reason.code}`}>
                  <StatusChip tone={reason.outcome === 'block' ? 'error' : 'warning'}>
                    {reason.outcome === 'block' ? t('countryPacks.check.reasonBlock') : t('countryPacks.check.reasonWarn')}
                  </StatusChip>{' '}
                  {reason.message}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </Card>
  );
}
