'use client';

import { Button, Card, CheckboxField, DataGrid, EmptyState, Fieldset, type GridColumn, SelectField, StatusChip, useToast } from '@whinora/whin-ui';
import { type FormEvent, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';

export type DataRegion = 'india' | 'uae' | 'eu' | 'us';
export type ProcessingLocation = DataRegion | 'this_server' | 'unknown';
export type ProviderLocationRow = {
  id: string;
  channel: 'email' | 'whatsapp' | 'sms';
  brandId: string;
  brandName: string;
  provider: string;
  role: 'primary' | 'failover';
  mode: 'mock' | 'live';
  location: ProcessingLocation;
  allowed: boolean;
};
export type DataRegionAnswer = {
  dataRegion: DataRegion;
  regions: { id: DataRegion; available: boolean }[];
  outsideRegionAllowed: boolean;
  providers: ProviderLocationRow[];
};

const REGION_KEYS: Record<DataRegion, MessageKey> = {
  india: 'settings.dataRegion.region.india',
  uae: 'settings.dataRegion.region.uae',
  eu: 'settings.dataRegion.region.eu',
  us: 'settings.dataRegion.region.us',
};
const LOCATION_KEYS: Record<ProcessingLocation, MessageKey> = {
  india: 'settings.dataRegion.region.india',
  uae: 'settings.dataRegion.region.uae',
  eu: 'settings.dataRegion.region.eu',
  us: 'settings.dataRegion.region.us',
  this_server: 'settings.dataRegion.location.thisServer',
  unknown: 'settings.dataRegion.location.unknown',
};
const CHANNEL_KEYS: Record<ProviderLocationRow['channel'], MessageKey> = {
  email: 'settings.dataRegion.channel.email',
  whatsapp: 'settings.dataRegion.channel.whatsapp',
  sms: 'settings.dataRegion.channel.sms',
};
const PROVIDER_KEYS: Record<string, MessageKey> = {
  mock: 'settings.dataRegion.provider.mock',
  ses: 'settings.dataRegion.provider.ses',
  sendgrid: 'settings.dataRegion.provider.sendgrid',
  brevo: 'settings.dataRegion.provider.brevo',
  mailgun: 'settings.dataRegion.provider.mailgun',
  resend: 'settings.dataRegion.provider.resend',
  smtp: 'settings.dataRegion.provider.smtp',
  meta_cloud: 'settings.dataRegion.provider.metaCloud',
  twilio: 'settings.dataRegion.provider.twilio',
  gupshup: 'settings.dataRegion.provider.gupshup',
  msg91: 'settings.dataRegion.provider.msg91',
};

/**
 * Settings → Data region (M19-07): where the company's data is kept, whether its email and
 * messaging providers may process data outside that region, and where each one does.
 */
export function DataRegionSettings(props: { initial: DataRegionAnswer; canEdit: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState(props.initial);
  const [region, setRegion] = useState<DataRegion>(props.initial.dataRegion);
  const [outside, setOutside] = useState(props.initial.outsideRegionAllowed);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const readOnly = !props.canEdit;
  const dirty = region !== data.dataRegion || outside !== data.outsideRegionAllowed;

  async function save(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const result = await api<DataRegionAnswer>('/v1/company/data-region', { method: 'PATCH', body: { dataRegion: region, outsideRegionAllowed: outside } });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      toast.show({ tone: 'error', message: result.problem.message || t('settings.dataRegion.saveFailed') });
      return;
    }
    setErrors({});
    setData(result.data);
    setRegion(result.data.dataRegion);
    setOutside(result.data.outsideRegionAllowed);
    toast.show({ tone: 'success', message: t('settings.dataRegion.saved') });
  }

  const providerName = (row: ProviderLocationRow) => t(PROVIDER_KEYS[row.provider] ?? 'settings.dataRegion.provider.other');
  const columns: GridColumn<ProviderLocationRow>[] = [
    { id: 'brand', header: t('settings.dataRegion.col.brand'), value: (row) => row.brandName, mobile: 'title' },
    { id: 'channel', header: t('settings.dataRegion.col.channel'), value: (row) => t(CHANNEL_KEYS[row.channel]), mobile: true },
    {
      id: 'provider',
      header: t('settings.dataRegion.col.provider'),
      value: (row) => providerName(row),
      render: (row) => (row.role === 'failover' ? t('settings.dataRegion.failover', { provider: providerName(row) }) : providerName(row)),
      mobile: 'subtitle',
    },
    { id: 'location', header: t('settings.dataRegion.col.location'), value: (row) => t(LOCATION_KEYS[row.location]), mobile: true },
    {
      id: 'allowed',
      header: t('settings.dataRegion.col.status'),
      value: (row) => (row.allowed ? 1 : 0),
      render: (row) => (row.allowed ? <StatusChip tone="success">{t('settings.dataRegion.allowed')}</StatusChip> : <StatusChip tone="error">{t('settings.dataRegion.refused')}</StatusChip>),
      mobile: true,
    },
  ];

  return (
    <div className="settings-stack">
      <form className="settings-form" noValidate onSubmit={(event) => void save(event)}>
        <Card title={t('settings.dataRegion.title')} icon="settings">
          <p className="muted settings-note">{readOnly ? t('settings.dataRegion.ownerOnly') : t('settings.dataRegion.intro')}</p>
          <Fieldset legend={t('settings.dataRegion.where')}>
            <SelectField
              label={t('settings.dataRegion.region')}
              value={region}
              disabled={readOnly}
              error={errors.dataRegion}
              options={data.regions.map((item) => ({
                value: item.id,
                label: item.available ? t(REGION_KEYS[item.id]) : t('settings.dataRegion.coming', { region: t(REGION_KEYS[item.id]) }),
                disabled: !item.available,
              }))}
              onChange={(event) => setRegion(event.target.value as DataRegion)}
            />
          </Fieldset>
          <Fieldset legend={t('settings.dataRegion.providers')}>
            <CheckboxField label={t('settings.dataRegion.outside')} checked={outside} disabled={readOnly} onChange={(event) => setOutside(event.target.checked)} />
          </Fieldset>
          <p className="muted settings-note">{t('settings.dataRegion.outsideHelp')}</p>
          {!readOnly && (
            <div className="settings-actions">
              <Button type="submit" variant="primary" icon="check" loading={busy} disabled={!dirty}>
                {t('settings.dataRegion.save')}
              </Button>
            </div>
          )}
        </Card>
      </form>

      <Card title={t('settings.dataRegion.listTitle')} icon="security">
        <p className="muted settings-note">{t('settings.dataRegion.listIntro')}</p>
        <DataGrid
          label={t('settings.dataRegion.listTitle')}
          columns={columns}
          rows={data.providers}
          rowKey={(row) => row.id}
          rowLabel={(row) => `${row.brandName} · ${providerName(row)}`}
          empty={<EmptyState icon="empty" title={t('settings.dataRegion.none')} text={t('settings.dataRegion.noneBody')} />}
        />
        <p className="muted settings-note">{t('settings.dataRegion.aiNote')}</p>
      </Card>
    </div>
  );
}
