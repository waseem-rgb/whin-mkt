'use client';

import { Button, Card, FactList, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';

export type PersonSending = { enabled: boolean; timeZone: string | null; day: number; week: number; perDay: number | null; perWeek: number | null };

/**
 * A contact's profile › Sending (M20-11): the marketing messages the person got in the last 24 hours
 * and 7 days, across all channels, against the company's caps (the Send Governor), and their own
 * time zone (quiet hours follow it). contacts:edit changes the time zone (audited).
 */
export function ContactSendingCard(props: { contactId: string; initial: PersonSending; canEdit: boolean; companyTimeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState(props.initial);
  const [zone, setZone] = useState(props.initial.timeZone ?? '');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const result = await api<PersonSending>(`/v1/sending/people/${props.contactId}/time-zone`, { method: 'PUT', body: { timeZone: zone.trim() || null } });
    setBusy(false);
    if (!result.ok) {
      const invalid = result.problem.fields.some((field) => field.field === 'timeZone');
      setError(invalid ? t('sending.person.zoneInvalid') : undefined);
      if (!invalid) toast.show({ tone: 'error', message: result.problem.message || t('sending.rules.saveFailed') });
      return;
    }
    setError(undefined);
    setData(result.data);
    toast.show({ tone: 'success', message: t('sending.person.saved') });
  }

  const ofCap = (count: number, cap: number | null) => (data.enabled && cap !== null ? t('sending.person.ofCap', { count, cap }) : String(count));
  return (
    <Card title={t('sending.person.title')} icon="submit">
      <FactList
        facts={[
          { id: 'week', label: t('sending.person.week'), value: ofCap(data.week, data.perWeek) },
          { id: 'day', label: t('sending.person.day'), value: ofCap(data.day, data.perDay) },
          { id: 'zone', label: t('sending.person.zone'), value: data.timeZone ?? t('sending.person.zoneDefault', { zone: props.companyTimeZone }), ltr: Boolean(data.timeZone) },
        ]}
      />
      {!data.enabled && <p className="muted small">{t('sending.person.rulesOff')}</p>}
      {props.canEdit && (
        <div className="settings-stack">
          <TextField label={t('sending.person.zoneLabel')} help={t('sending.person.zoneHelp')} dir="ltr" value={zone} error={error} onChange={(event) => setZone(event.target.value)} />
          <div className="settings-actions">
            <Button onClick={() => void save()} loading={busy}>
              {t('sending.person.saveZone')}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
