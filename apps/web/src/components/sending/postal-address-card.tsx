'use client';

import { Button, Card, FactList, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';

export type PostalAddress = { line1: string; line2: string | null; city: string; region: string | null; postalCode: string | null; country: string; undeliverable: boolean; undeliverableAt: string | null; updatedAt: string };
type Draft = { line1: string; line2: string; city: string; region: string; postalCode: string; country: string };

const toDraft = (address: PostalAddress | null): Draft => ({ line1: address?.line1 ?? '', line2: address?.line2 ?? '', city: address?.city ?? '', region: address?.region ?? '', postalCode: address?.postalCode ?? '', country: address?.country ?? '' });
const FIELDS = ['line1', 'line2', 'city', 'region', 'postalCode', 'country'] as const;

/** A contact's profile › Postal address (M20-10): for direct mail; contacts:edit changes it (audited). */
export function PostalAddressCard(props: { contactId: string; initial: PostalAddress | null; canEdit: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [address, setAddress] = useState(props.initial);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>(toDraft(props.initial));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);

  async function save() {
    setBusy(true);
    setProblem(null);
    const result = await api<{ address: PostalAddress | null }>(`/v1/contacts/${props.contactId}/postal-address`, { method: 'PUT', body: { ...draft, country: draft.country.trim().toUpperCase() } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setAddress(result.data.address);
    setEditing(false);
    toast.show({ tone: 'success', message: t('sending.postal.saved') });
  }

  const label = (field: (typeof FIELDS)[number]) => {
    const names = { line1: t('sending.postal.line1'), line2: t('sending.postal.line2'), city: t('sending.postal.city'), region: t('sending.postal.region'), postalCode: t('sending.postal.postalCode'), country: t('sending.postal.country') };
    return names[field];
  };
  return (
    <Card
      title={t('sending.postal.title')}
      icon="inbox"
      actions={address?.undeliverable ? <StatusChip tone="error">{t('sending.postal.undeliverable')}</StatusChip> : undefined}
    >
      {editing ? (
        <div className="send-form">
          {FIELDS.map((field) => (
            <TextField key={field} label={label(field)} value={draft[field]} maxLength={field === 'country' ? 2 : 200} help={field === 'country' ? t('sending.postal.countryHelp') : undefined} onChange={(event) => setDraft((current) => ({ ...current, [field]: event.target.value }))} error={errors[field]} />
          ))}
          <div className="send-actions">
            <Button variant="tertiary" onClick={() => setEditing(false)}>
              {t('sending.postal.cancel')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {t('sending.postal.save')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {address ? (
            <FactList facts={FIELDS.filter((field) => address[field]).map((field) => ({ id: field, label: label(field), value: <bdi>{String(address[field])}</bdi> }))} />
          ) : (
            <p className="push-muted">{t('sending.postal.none')}</p>
          )}
          {props.canEdit && (
            <Button variant="outline" onClick={() => { setDraft(toDraft(address)); setEditing(true); }}>
              {address ? t('sending.postal.edit') : t('sending.postal.add')}
            </Button>
          )}
        </>
      )}
    </Card>
  );
}
