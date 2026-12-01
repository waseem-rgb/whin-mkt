'use client';

import { Button, CheckboxField, DateField, Fieldset, SelectField, SideSheet, TextField } from '@whinora/whin-ui';
import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { LANGUAGE_NAMES, LOCALES, type Locale } from '@/i18n/locale-basics';
import { api, fieldErrors } from '@/lib/api-client';
import { type Contact, type CustomField, fieldLabel } from '@/lib/contacts';

export type Option = { id: string; name: string };
export type FormContext = { brands: Option[]; owners: Option[]; fields: CustomField[] };

type Values = {
  firstName: string;
  lastName: string;
  displayName: string;
  email: string;
  phone: string;
  whatsapp: string;
  language: Locale;
  city: string;
  country: string;
  companyName: string;
  source: string;
  ownerId: string;
  tags: string;
  brandIds: string[];
  custom: Record<string, string>;
};

type Match = { id: string; displayName: string; field: 'email' | 'phone' | 'whatsapp'; visible: boolean };

function valuesOf(contact: Contact | null, country: string, brands: Option[]): Values {
  return {
    firstName: contact?.firstName ?? '',
    lastName: contact?.lastName ?? '',
    displayName: contact && contact.displayName !== [contact.firstName, contact.lastName].filter(Boolean).join(' ') ? contact.displayName : '',
    email: contact?.email ?? '',
    phone: contact?.phone ?? '',
    whatsapp: contact?.whatsapp ?? '',
    language: contact?.language ?? 'en',
    city: contact?.city ?? '',
    country: contact?.country ?? country,
    companyName: contact?.companyName ?? '',
    source: contact?.source ?? 'manual',
    ownerId: contact?.ownerId ?? '',
    tags: contact?.tags.join(', ') ?? '',
    brandIds: contact?.brandIds ?? (brands.length === 1 ? [brands[0]!.id] : []),
    custom: { ...(contact?.custom ?? {}) },
  };
}

/** What is sent: everything on create; on edit only what changed. */
function bodyOf(values: Values, before: Values | null): Record<string, unknown> {
  const full: Record<string, unknown> = {
    firstName: values.firstName,
    lastName: values.lastName,
    displayName: values.displayName,
    email: values.email,
    phone: values.phone,
    whatsapp: values.whatsapp,
    language: values.language,
    city: values.city,
    country: values.country,
    companyName: values.companyName,
    source: values.source || 'manual',
    ownerId: values.ownerId || null,
    tags: values.tags
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean),
    brandIds: values.brandIds,
    custom: Object.fromEntries(Object.entries(values.custom).map(([key, value]) => [key, value === '' ? null : value])),
  };
  if (!before) return full;
  const old = bodyOf(before, null);
  return Object.fromEntries(Object.entries(full).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(old[key])));
}

/**
 * The contact's fields (M01-01), for "Add contact" (a side sheet) and the profile's Details tab.
 * Email and phone are checked for duplicates as they are typed (after leaving the field).
 */
export function ContactForm(props: {
  contact: Contact | null;
  context: FormContext;
  companyCountry: string;
  formId: string;
  onSaved: (contact: Contact) => void;
  onDirty?: (dirty: boolean) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const initial = valuesOf(props.contact, props.companyCountry, props.context.brands);
  const [values, setValues] = useState<Values>(initial);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  // M01 system test MF-3: the email or phone belonged to an erased person.
  const [erased, setErased] = useState<{ canConfirm: boolean } | null>(null);
  const [confirmErased, setConfirmErased] = useState(false);
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const { onDirty } = props;
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);

  const set = <K extends keyof Values>(key: K, value: Values[K]) => setValues((before) => ({ ...before, [key]: value }));

  async function checkDuplicates() {
    const params = new URLSearchParams();
    if (values.email.trim()) params.set('email', values.email.trim());
    if (values.phone.trim()) params.set('phone', values.phone.trim());
    if (!params.toString()) return setMatches([]);
    if (props.contact) params.set('exceptId', props.contact.id);
    const result = await api<{ matches: Match[] }>(`/v1/contacts/check?${params.toString()}`);
    if (result.ok) setMatches(result.data.matches);
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    props.onBusy?.(true);
    const body = { ...bodyOf(values, props.contact ? initial : null), ...(erased?.canConfirm && confirmErased ? { confirmErased: true } : {}) };
    const result = props.contact
      ? await api<Contact>(`/v1/contacts/${props.contact.id}`, { method: 'PATCH', body })
      : await api<Contact>('/v1/contacts', { method: 'POST', body });
    props.onBusy?.(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      setProblem(result.problem.fields.length ? null : result.problem.message || t('contacts.saveFailed'));
      if (result.problem.code === 'contact_duplicate') void checkDuplicates();
      if (result.problem.code === 'contact_previously_erased') {
        setErased({ canConfirm: result.problem.details?.canConfirm === true });
        setProblem(null);
      }
      return;
    }
    setErased(null);
    setErrors({});
    setProblem(null);
    props.onSaved(result.data);
  }

  const activeFields = props.context.fields.filter((field) => field.status === 'active');

  return (
    <form id={props.formId} className="contact-form" noValidate onSubmit={(event) => void submit(event)}>
      {problem && (
        <p className="settings-problem" role="alert">
          {problem}
        </p>
      )}
      {erased && (
        <div className="contact-duplicate" role="alert">
          <p>{t('contacts.erasedWarning')}</p>
          {erased.canConfirm ? (
            <CheckboxField label={t('contacts.erasedConfirm')} checked={confirmErased} onChange={(event) => setConfirmErased(event.target.checked)} />
          ) : (
            <p>{t('contacts.erasedNoPermission')}</p>
          )}
        </div>
      )}
      {matches.length > 0 && (
        <div className="contact-duplicate" role="status">
          {matches.map((match) => (
            <p key={`${match.field}-${match.id}`}>
              {match.visible ? (
                <>
                  {t('contacts.dup.warning', { name: match.displayName, field: t(`contacts.dup.field.${match.field}` as MessageKey) })}{' '}
                  <Link href={`/audience/${match.id}`}>{t('contacts.dup.open', { name: match.displayName })}</Link>
                </>
              ) : (
                t('contacts.dup.hidden', { field: t(`contacts.dup.field.${match.field}` as MessageKey) })
              )}
            </p>
          ))}
        </div>
      )}
      <Fieldset legend={t('contacts.col.name')} columns={2}>
        <TextField label={t('contacts.field.firstName')} value={values.firstName} maxLength={100} error={errors.firstName} onChange={(e) => set('firstName', e.target.value)} />
        <TextField label={t('contacts.field.lastName')} value={values.lastName} maxLength={100} error={errors.lastName} onChange={(e) => set('lastName', e.target.value)} />
        <TextField
          wide
          label={t('contacts.field.displayName')}
          help={t('contacts.field.displayNameHelp')}
          value={values.displayName}
          maxLength={200}
          error={errors.displayName}
          onChange={(e) => set('displayName', e.target.value)}
        />
      </Fieldset>
      <Fieldset legend={t('contacts.col.consent')} columns={2}>
        <TextField
          wide
          type="email"
          dir="ltr"
          label={t('contacts.field.email')}
          value={values.email}
          maxLength={254}
          error={errors.email}
          onChange={(e) => set('email', e.target.value)}
          onBlur={() => void checkDuplicates()}
        />
        <TextField
          type="tel"
          dir="ltr"
          label={t('contacts.field.phone')}
          help={t('contacts.field.phoneHelp')}
          value={values.phone}
          maxLength={40}
          error={errors.phone}
          onChange={(e) => set('phone', e.target.value)}
          onBlur={() => void checkDuplicates()}
        />
        <TextField type="tel" dir="ltr" label={t('contacts.field.whatsapp')} value={values.whatsapp} maxLength={40} error={errors.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} />
        <SelectField
          label={t('contacts.field.language')}
          value={values.language}
          error={errors.language}
          options={LOCALES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
          onChange={(e) => set('language', e.target.value as Locale)}
        />
        <TextField label={t('contacts.field.city')} value={values.city} maxLength={100} error={errors.city} onChange={(e) => set('city', e.target.value)} />
        <TextField
          dir="ltr"
          label={t('contacts.field.country')}
          help={t('contacts.field.countryHelp')}
          value={values.country}
          maxLength={2}
          error={errors.country}
          onChange={(e) => set('country', e.target.value.toUpperCase())}
        />
        <TextField label={t('contacts.field.companyName')} value={values.companyName} maxLength={200} error={errors.companyName} onChange={(e) => set('companyName', e.target.value)} />
        <TextField dir="ltr" label={t('contacts.field.source')} value={values.source} maxLength={40} error={errors.source} onChange={(e) => set('source', e.target.value.toLowerCase())} />
        <SelectField
          label={t('contacts.field.owner')}
          value={values.ownerId}
          error={errors.ownerId}
          options={[{ value: '', label: t('contacts.field.noOwner') }, ...props.context.owners.map((owner) => ({ value: owner.id, label: owner.name }))]}
          onChange={(e) => set('ownerId', e.target.value)}
        />
        <TextField wide label={t('contacts.field.tags')} help={t('contacts.field.tagsHelp')} value={values.tags} error={errors.tags} onChange={(e) => set('tags', e.target.value)} />
      </Fieldset>
      <Fieldset legend={t('contacts.field.brands')}>
        {props.context.brands.map((brand) => (
          <CheckboxField
            key={brand.id}
            label={brand.name}
            checked={values.brandIds.includes(brand.id)}
            onChange={(e) => set('brandIds', e.target.checked ? [...values.brandIds, brand.id] : values.brandIds.filter((id) => id !== brand.id))}
          />
        ))}
        {errors.brandIds && (
          <p className="field-error" role="alert">
            {errors.brandIds}
          </p>
        )}
      </Fieldset>
      {activeFields.length > 0 && (
        <Fieldset legend={t('contacts.field.customTitle')} columns={2}>
          {activeFields.map((field) => {
            const common = {
              key: field.key,
              label: fieldLabel(field, locale),
              required: field.required,
              value: values.custom[field.key] ?? '',
              error: errors[`custom.${field.key}`],
            };
            const change = (value: string) => set('custom', { ...values.custom, [field.key]: value });
            if (field.type === 'select') {
              return (
                <SelectField
                  {...common}
                  key={field.key}
                  options={[{ value: '', label: '—' }, ...field.options.map((option) => ({ value: option, label: option }))]}
                  onChange={(e) => change(e.target.value)}
                />
              );
            }
            if (field.type === 'date') return <DateField {...common} key={field.key} onChange={(e) => change(e.target.value)} />;
            return <TextField {...common} key={field.key} inputMode={field.type === 'number' ? 'decimal' : undefined} dir={field.type === 'number' ? 'ltr' : undefined} onChange={(e) => change(e.target.value)} />;
          })}
        </Fieldset>
      )}
    </form>
  );
}

/** "Add contact" (M01-01): the side sheet around the form. */
export function AddContactSheet(props: { context: FormContext; companyCountry: string; onClose: () => void; onSaved: (contact: Contact) => void }) {
  const { t } = useI18n();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <SideSheet
      open
      size="lg"
      dirty={dirty}
      onClose={props.onClose}
      title={t('contacts.sheet.addTitle')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('contacts.cancel')}</Button>
          <Button variant="primary" type="submit" form="add-contact" loading={busy}>
            {t('contacts.save')}
          </Button>
        </>
      )}
    >
      <ContactForm formId="add-contact" contact={null} context={props.context} companyCountry={props.companyCountry} onSaved={props.onSaved} onDirty={setDirty} onBusy={setBusy} />
    </SideSheet>
  );
}
