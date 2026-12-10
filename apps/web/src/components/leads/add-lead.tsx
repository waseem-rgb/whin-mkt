'use client';

import { Button, CheckboxField, DateField, Modal, SelectField, TextAreaField, TextField, TimeField } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { CONSENT_CHANNELS, CONSENT_HOW, channelKey, howKey } from '@/lib/prospects';

type Option = { id: string; name: string };
type Channel = (typeof CONSENT_CHANNELS)[number];
type How = (typeof CONSENT_HOW)[number];
type Basis = 'service_reply_only' | 'none';

const today = () => new Date().toLocaleDateString('en-CA');
const nowTime = () => new Date().toTimeString().slice(0, 5);

/**
 * M18-05 (WD-231): add a lead by hand: the person, what they need, an owner, and the consent they
 * gave (channels, with the exact words to read out; how and when). With no consent ticked, staff
 * choose reply-to-their-enquiry-only or no marketing. It goes through the lead intake.
 */
export function AddLeadDialog(props: { brands: Option[]; members: Option[]; onClose: () => void; onDone: (leadId: string) => void }) {
  const { t, locale } = useI18n();
  const [brandId, setBrandId] = useState(props.brands.length === 1 ? props.brands[0]!.id : '');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [city, setCity] = useState('');
  const [need, setNeed] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [language, setLanguage] = useState<string>(['en', 'ar', 'hi'].includes(locale) ? locale : 'en');
  const [channels, setChannels] = useState<Channel[]>([]);
  const [wording, setWording] = useState<Record<string, string> | null>(null);
  const [how, setHow] = useState<How | ''>('');
  const [date, setDate] = useState(today());
  const [time, setTime] = useState(nowTime());
  const [basis, setBasis] = useState<Basis | ''>('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);

  // The consent words depend on the brand and the person's language.
  useEffect(() => {
    if (!brandId) {
      setWording(null);
      return;
    }
    let live = true;
    void api<Record<string, string>>(`/v1/leads/manual/wording?brandId=${brandId}&language=${language}`).then((result) => {
      if (live) setWording(result.ok ? result.data : null);
    });
    return () => {
      live = false;
    };
  }, [brandId, language]);

  const toggle = (channel: Channel, on: boolean) => setChannels((current) => (on ? [...current, channel] : current.filter((item) => item !== channel)));

  async function submit() {
    setBusy(true);
    setFailure('');
    const consentAt = channels.length && date && time ? new Date(date + 'T' + time).toISOString() : null;
    const result = await api<{ leadId: string }>('/v1/leads/manual', {
      method: 'POST',
      body: {
        brandId,
        firstName,
        lastName,
        email,
        phone,
        companyName,
        city,
        need,
        language,
        ...(ownerId ? { ownerId } : {}),
        consents: channels,
        ...(channels.length ? { consentHow: how || null, consentAt } : { basis: basis || null }),
      },
    });
    setBusy(false);
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setProblems(fields);
      if (!Object.keys(fields).length) setFailure(result.problem.message || t('leads.add.failed'));
      return;
    }
    props.onDone(result.data.leadId);
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('leads.add.title')}
      description={t('leads.add.text')}
      footer={
        <>
          <Button variant="outline" onClick={props.onClose}>
            {t('prospects.convert.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('leads.add.submit')}
          </Button>
        </>
      }
    >
      <div className="prospect-form">
        {failure && (
          <p className="field-error" role="alert">
            {failure}
          </p>
        )}
        <SelectField label={t('prospects.finder.brand')} value={brandId} error={problems.brandId} required options={[{ value: '', label: t('prospects.finder.chooseBrand') }, ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]} onChange={(event) => setBrandId(event.target.value)} />
        <TextField label={t('prospects.convert.firstName')} value={firstName} maxLength={100} error={problems.firstName} required onChange={(event) => setFirstName(event.target.value)} />
        <TextField label={t('prospects.convert.lastName')} value={lastName} maxLength={100} onChange={(event) => setLastName(event.target.value)} />
        <TextField label={t('prospects.convert.email')} type="email" dir="ltr" value={email} maxLength={254} error={problems.email} onChange={(event) => setEmail(event.target.value)} />
        <TextField label={t('prospects.convert.phone')} type="tel" dir="ltr" value={phone} maxLength={40} error={problems.phone} help={t('prospects.convert.phoneHelp')} onChange={(event) => setPhone(event.target.value)} />
        <TextField label={t('leads.add.company')} value={companyName} maxLength={200} onChange={(event) => setCompanyName(event.target.value)} />
        <TextField label={t('leads.add.city')} value={city} maxLength={100} onChange={(event) => setCity(event.target.value)} />
        <TextAreaField label={t('leads.add.need')} value={need} maxLength={1000} rows={2} onChange={(event) => setNeed(event.target.value)} />
        <SelectField label={t('leads.add.owner')} value={ownerId} error={problems.ownerId} options={[{ value: '', label: t('leads.add.ownerAuto') }, ...props.members.map((member) => ({ value: member.id, label: member.name }))]} onChange={(event) => setOwnerId(event.target.value)} />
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
              {wording?.[channel] && <p className="muted">“{wording[channel]}”</p>}
            </div>
          ))}
          {problems.consents && (
            <p className="field-error" role="alert">
              {problems.consents}
            </p>
          )}
        </fieldset>
        {channels.length > 0 ? (
          <>
            <SelectField label={t('prospects.convert.how')} value={how} error={problems.consentHow} options={[{ value: '', label: t('prospects.finder.choose') }, ...CONSENT_HOW.map((value) => ({ value, label: t(howKey(value)) }))]} onChange={(event) => setHow(event.target.value as How | '')} />
            <div className="prospect-when">
              <DateField label={t('prospects.convert.date')} value={date} error={problems.consentAt} onChange={(event) => setDate(event.target.value)} />
              <TimeField label={t('prospects.convert.time')} value={time} onChange={(event) => setTime(event.target.value)} />
            </div>
          </>
        ) : (
          <SelectField
            label={t('leads.add.basis')}
            value={basis}
            error={problems.basis}
            required
            options={[
              { value: '', label: t('prospects.finder.choose') },
              { value: 'service_reply_only', label: t('leads.add.basis.reply') },
              { value: 'none', label: t('leads.add.basis.none') },
            ]}
            onChange={(event) => setBasis(event.target.value as Basis | '')}
          />
        )}
      </div>
    </Modal>
  );
}
