'use client';

import { Button, buttonClass, Card, CheckboxField, DateField, FactList, Modal, PageHeader, SelectField, StatusChip, SupportBanner, TextAreaField, TextField, TimeField, useToast } from '@whinora/whin-ui';
import { CopyValue } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { CALL_OUTCOMES, CONSENT_CHANNELS, CONSENT_HOW, type CallOutcome, channelKey, HAND_STATUSES, howKey, outcomeKey, PHONE_CHECK_HELP, type ProspectDetail, STATUS_TONES, statusKey } from '@/lib/prospects';
import { CampaignPath } from './campaign-path';
import { PlacePhone, PlaceRating, PlaceWebsite, PoweredByGoogle } from './place-bits';

type Option = { id: string; name: string };
type Channel = (typeof CONSENT_CHANNELS)[number];
type How = (typeof CONSENT_HOW)[number];

const today = () => new Date().toLocaleDateString('en-CA');
const nowTime = () => new Date().toTimeString().slice(0, 5);

/**
 * M18-02 (WD-230, WD-231): one prospect, worked one at a time. The business (read from Google
 * now), its status, owner and notes; calls with their outcome, after the do-not-call register check
 * the country pack asks for; a personal invitation link to one form; and turning the person who
 * agreed into a lead with the consent they gave. Nothing here sends a message.
 */
export function ProspectDetailPage(props: { initial: ProspectDetail; forms: (Option & { brandName: string })[]; brands: Option[]; members: Option[]; timeZone: string; language: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [detail, setDetail] = useState(props.initial);
  const [status, setStatus] = useState<string>(props.initial.status);
  const [ownerId, setOwnerId] = useState(props.initial.owner?.id ?? '');
  const [notes, setNotes] = useState(props.initial.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<CallOutcome | ''>('');
  const [callNote, setCallNote] = useState('');
  const [checked, setChecked] = useState(false);
  const [callProblems, setCallProblems] = useState<Record<string, string>>({});
  const [logging, setLogging] = useState(false);
  const [formId, setFormId] = useState(props.forms.length === 1 ? props.forms[0]!.id : '');
  const [link, setLink] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [converting, setConverting] = useState(false);

  const closed = detail.status === 'converted' || detail.status === 'do_not_contact';
  const editable = detail.canEdit && !closed;
  const name = detail.place?.name ?? t('prospects.list.gone');
  const registry = detail.callCheck?.registries.map((item) => item.name).join(', ') ?? '';

  async function reload() {
    const result = await api<ProspectDetail>(`/v1/prospects/${detail.id}`);
    if (result.ok) {
      setDetail(result.data);
      setStatus(result.data.status);
    }
  }

  async function saveDetails() {
    setSaving(true);
    const result = await api<{ status: string }>(`/v1/prospects/${detail.id}`, { method: 'PATCH', body: { status, notes: notes.trim() || null, ...(ownerId ? { ownerId } : {}) } });
    setSaving(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('prospects.detail.saveFailed') });
      return;
    }
    toast.show({ tone: 'success', message: t('prospects.detail.saved') });
    await reload();
  }

  async function logCall() {
    if (!outcome) {
      setCallProblems({ outcome: t('prospects.call.chooseOutcome') });
      return;
    }
    setLogging(true);
    const result = await api<{ status: string }>(`/v1/prospects/${detail.id}/calls`, { method: 'POST', body: { outcome, note: callNote, registryChecked: checked } });
    setLogging(false);
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setCallProblems(fields);
      if (!Object.keys(fields).length) toast.show({ tone: 'error', message: result.problem.message || t('prospects.call.failed') });
      return;
    }
    setCallProblems({});
    setOutcome('');
    setCallNote('');
    setChecked(false);
    toast.show({ tone: 'success', message: t('prospects.call.logged') });
    await reload();
  }

  async function invite() {
    setInviting(true);
    const result = await api<{ url: string }>(`/v1/prospects/${detail.id}/invite`, { method: 'POST', body: { formId } });
    setInviting(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('prospects.invite.failed') });
      return;
    }
    setLink(result.data.url);
    await reload();
  }

  return (
    <div className="prospects-page">
      <PageHeader
        title={name}
        subtitle={[detail.place?.category, detail.place?.area].filter(Boolean).join(' · ')}
        actions={
          <>
            {editable && (
              <Button variant="primary" onClick={() => setConverting(true)}>
                {t('prospects.convert.open')}
              </Button>
            )}
            {detail.leadId && (
              <Link className={buttonClass('primary')} href={`/leads/${detail.leadId}`}>
                {t('prospects.detail.openLead')}
              </Link>
            )}
          </>
        }
      />
      {detail.provider === 'mock' && <SupportBanner tone="warning" title={t('prospects.finder.practiceTitle')} text={t('prospects.finder.practiceText')} />}
      {detail.status === 'do_not_contact' && <SupportBanner tone="warning" title={t('prospects.detail.dncTitle')} text={t('prospects.detail.dncText')} />}
      {detail.status === 'converted' && <SupportBanner title={t('prospects.detail.convertedTitle')} text={t('prospects.detail.convertedText')} icon="check" />}

      <CampaignPath detail={detail} />

      <div className="prospect-grid">
        <Card title={t('prospects.detail.business')}>
          <FactList
            facts={[
              { id: 'status', label: t('prospects.col.status'), value: <StatusChip tone={STATUS_TONES[detail.status]}>{t(statusKey(detail.status))}</StatusChip> },
              { id: 'phone', label: t('prospects.col.phone'), value: (
                  <span className="prospect-phone-check">
                    <PlacePhone phone={detail.place?.phone ?? null} check={detail.phoneCheck} callable={detail.status !== 'do_not_contact'} />
                    <span className="muted">{t(PHONE_CHECK_HELP[detail.phoneCheck])}</span>
                  </span>
                ) },
              { id: 'address', label: t('prospects.col.address'), value: detail.place?.address },
              ...(detail.place?.closed ? [{ id: 'closed', label: t('prospects.detail.open'), value: <StatusChip tone="error">{t(detail.place.closed === 'permanently' ? 'prospects.closed.permanently' : 'prospects.closed.temporarily')}</StatusChip> }] : []),
              { id: 'website', label: t('prospects.col.website'), value: <PlaceWebsite url={detail.place?.website ?? null} /> },
              { id: 'rating', label: t('prospects.col.rating'), value: detail.place ? <PlaceRating place={detail.place} /> : null },
              { id: 'maps', label: t('prospects.detail.maps'), value: detail.place?.mapsUrl ? <a href={detail.place.mapsUrl} target="_blank" rel="noopener noreferrer">{t('prospects.openMaps')}</a> : null },
              { id: 'brand', label: t('prospects.col.brand'), value: detail.brand?.name },
              { id: 'campaign', label: t('prospects.col.campaign'), value: detail.campaign?.name },
              { id: 'search', label: t('prospects.detail.search'), value: detail.searchText },
              { id: 'saved', label: t('prospects.col.saved'), value: formatDateTime(t, detail.createdAt, props.timeZone) },
            ]}
          />
          <PoweredByGoogle />
          {editable && (
            <div className="prospect-form">
              <SelectField label={t('prospects.col.status')} value={status} options={HAND_STATUSES.map((value) => ({ value, label: t(statusKey(value)) }))} onChange={(event) => setStatus(event.target.value)} />
              <SelectField label={t('prospects.col.owner')} value={ownerId} options={[{ value: '', label: t('prospects.finder.choose') }, ...props.members.map((member) => ({ value: member.id, label: member.name }))]} onChange={(event) => setOwnerId(event.target.value)} />
              <TextAreaField label={t('prospects.detail.notes')} value={notes} maxLength={2000} rows={3} onChange={(event) => setNotes(event.target.value)} />
              <div>
                <Button loading={saving} onClick={() => void saveDetails()}>
                  {t('prospects.detail.save')}
                </Button>
              </div>
            </div>
          )}
          {!editable && detail.notes && <p className="prospect-notes">{detail.notes}</p>}
        </Card>

        <Card title={t('prospects.call.title')}>
          {editable && (
            <>
              {detail.callCheck && <SupportBanner tone="warning" title={t('prospects.call.registryTitle')} text={t('prospects.call.registryText', { registry })} />}
              <p className="muted">{t('prospects.call.hint')}</p>
              <div className="prospect-form">
                <SelectField label={t('prospects.call.outcome')} value={outcome} error={callProblems.outcome} options={[{ value: '', label: t('prospects.finder.choose') }, ...CALL_OUTCOMES.map((value) => ({ value, label: t(outcomeKey(value)) }))]} onChange={(event) => setOutcome(event.target.value as CallOutcome | '')} />
                <TextAreaField label={t('prospects.call.note')} value={callNote} maxLength={1000} rows={2} error={callProblems.note} onChange={(event) => setCallNote(event.target.value)} />
                {detail.callCheck && outcome !== 'do_not_contact' && <CheckboxField label={t('prospects.call.registryChecked', { registry })} checked={checked} onChange={(event) => setChecked(event.target.checked)} />}
                {callProblems.registryChecked && (
                  <p className="field-error" role="alert">
                    {callProblems.registryChecked}
                  </p>
                )}
                <div>
                  <Button variant="primary" loading={logging} onClick={() => void logCall()}>
                    {t('prospects.call.log')}
                  </Button>
                </div>
              </div>
            </>
          )}
          {detail.calls.length ? (
            <ul className="prospect-history">
              {detail.calls.map((call) => (
                <li key={call.id}>
                  <strong>{t(outcomeKey(call.outcome))}</strong>
                  <span className="muted">{t('prospects.call.byOn', { name: call.by, at: formatDateTime(t, call.at, props.timeZone) })}</span>
                  {call.note && <span>{call.note}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{t('prospects.call.none')}</p>
          )}
        </Card>

        <Card title={t('prospects.invite.title')}>
          <p className="muted">{t('prospects.invite.hint')}</p>
          {editable &&
            (props.forms.length ? (
              <div className="prospect-form">
                <SelectField label={t('prospects.invite.form')} value={formId} options={[{ value: '', label: t('prospects.finder.choose') }, ...props.forms.map((form) => ({ value: form.id, label: detail.brand ? form.name : form.name + ' · ' + form.brandName }))]} onChange={(event) => setFormId(event.target.value)} />
                <div>
                  <Button loading={inviting} disabled={!formId} onClick={() => void invite()}>
                    {t('prospects.invite.create')}
                  </Button>
                </div>
                {link && (
                  <>
                    <CopyValue label={t('prospects.invite.link')} value={link} copyLabel={t('prospects.invite.copy')} copiedLabel={t('prospects.invite.copied')} failedLabel={t('prospects.invite.copyFailed')} />
                    <p className="muted">{t('prospects.invite.once')}</p>
                  </>
                )}
              </div>
            ) : (
              <p className="muted">
                {t('prospects.invite.noForms')} <Link href="/forms">{t('prospects.invite.openForms')}</Link>
              </p>
            ))}
          {detail.invites.length > 0 && (
            <ul className="prospect-history">
              {detail.invites.map((item) => (
                <li key={item.id}>
                  <strong>{item.form.name}</strong>
                  <span className="muted">{t('prospects.call.byOn', { name: item.by, at: formatDateTime(t, item.at, props.timeZone) })}</span>
                  <span>{item.usedAt ? t('prospects.invite.used', { at: formatDateTime(t, item.usedAt, props.timeZone) }) : t('prospects.invite.notUsed')}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {converting && (
        <ConvertDialog
          detail={detail}
          brands={props.brands}
          language={props.language}
          onClose={() => setConverting(false)}
          onDone={(leadId) => {
            setConverting(false);
            toast.show({ tone: 'success', message: t('prospects.convert.done') });
            router.push(`/leads/${leadId}`);
          }}
        />
      )}
    </div>
  );
}

/** Turn into a lead: the person who agreed, and the consent they gave (channel, how, when). */
function ConvertDialog(props: { detail: ProspectDetail; brands: Option[]; language: string; onClose: () => void; onDone: (leadId: string) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [language, setLanguage] = useState(['en', 'ar', 'hi'].includes(props.language) ? props.language : 'en');
  const [brandId, setBrandId] = useState(props.detail.brand?.id ?? (props.brands.length === 1 ? props.brands[0]!.id : ''));
  const [channels, setChannels] = useState<Channel[]>([]);
  const [how, setHow] = useState<How | ''>('');
  const [date, setDate] = useState(today());
  const [time, setTime] = useState(nowTime());
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const toggle = (channel: Channel, on: boolean) => setChannels((current) => (on ? [...current, channel] : current.filter((item) => item !== channel)));

  async function submit() {
    setBusy(true);
    const consentAt = channels.length && date && time ? new Date(date + 'T' + time).toISOString() : null;
    const result = await api<{ leadId: string }>(`/v1/prospects/${props.detail.id}/convert`, {
      method: 'POST',
      body: { firstName, lastName, email, phone, language, consents: channels, ...(channels.length ? { consentHow: how || null, consentAt } : {}), ...(props.detail.brand ? {} : { brandId }) },
    });
    setBusy(false);
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setProblems(fields);
      if (!Object.keys(fields).length || fields.brandId) toast.show({ tone: 'error', message: fields.brandId ?? (result.problem.message || t('prospects.convert.failed')) });
      return;
    }
    props.onDone(result.data.leadId);
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('prospects.convert.title')}
      description={t('prospects.convert.text')}
      footer={
        <>
          <Button variant="outline" onClick={props.onClose}>
            {t('prospects.convert.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('prospects.convert.submit')}
          </Button>
        </>
      }
    >
      <div className="prospect-form">
        {!props.detail.brand && (
          <SelectField label={t('prospects.finder.brand')} value={brandId} error={problems.brandId} options={[{ value: '', label: t('prospects.finder.chooseBrand') }, ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} onChange={(event) => setBrandId(event.target.value)} />
        )}
        <TextField label={t('prospects.convert.firstName')} value={firstName} maxLength={100} error={problems.firstName} required onChange={(event) => setFirstName(event.target.value)} />
        <TextField label={t('prospects.convert.lastName')} value={lastName} maxLength={100} error={problems.lastName} onChange={(event) => setLastName(event.target.value)} />
        <TextField label={t('prospects.convert.email')} type="email" dir="ltr" value={email} maxLength={254} error={problems.email} onChange={(event) => setEmail(event.target.value)} />
        <TextField label={t('prospects.convert.phone')} type="tel" dir="ltr" value={phone} maxLength={40} error={problems.phone} help={t('prospects.convert.phoneHelp')} onChange={(event) => setPhone(event.target.value)} />
        <SelectField
          label={t('prospects.convert.language')}
          value={language}
          options={[
            { value: 'en', label: t('prospects.convert.lang.en') },
            { value: 'ar', label: t('prospects.convert.lang.ar') },
            { value: 'hi', label: t('prospects.convert.lang.hi') },
          ]}
          onChange={(event) => setLanguage(event.target.value)}
        />
        <fieldset className="prospect-consents">
          <legend>{t('prospects.convert.consents')}</legend>
          <p className="muted">{t('prospects.convert.consentsHint')}</p>
          {CONSENT_CHANNELS.map((channel) => (
            <div key={channel} className="prospect-consent">
              <CheckboxField label={t(channelKey(channel))} checked={channels.includes(channel)} onChange={(event) => toggle(channel, event.target.checked)} />
              <p className="muted">“{props.detail.consentWording[channel]}”</p>
            </div>
          ))}
          {problems.consents && (
            <p className="field-error" role="alert">
              {problems.consents}
            </p>
          )}
        </fieldset>
        {channels.length > 0 && (
          <>
            <SelectField label={t('prospects.convert.how')} value={how} error={problems.consentHow} options={[{ value: '', label: t('prospects.finder.choose') }, ...CONSENT_HOW.map((value) => ({ value, label: t(howKey(value)) }))]} onChange={(event) => setHow(event.target.value as How | '')} />
            <div className="prospect-when">
              <DateField label={t('prospects.convert.date')} value={date} error={problems.consentAt} onChange={(event) => setDate(event.target.value)} />
              <TimeField label={t('prospects.convert.time')} value={time} onChange={(event) => setTime(event.target.value)} />
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
