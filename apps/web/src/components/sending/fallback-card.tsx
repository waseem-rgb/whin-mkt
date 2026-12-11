'use client';

import { Button, Card, CheckboxField, DataGrid, type GridColumn, SelectField, SideSheet, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { type FormEvent, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';

export const FALLBACK_CHANNELS = ['whatsapp', 'sms', 'rcs', 'push', 'email', 'voice'] as const;
export type FallbackChannel = (typeof FALLBACK_CHANNELS)[number];
export type FallbackRule = {
  id: string;
  brandId: string;
  position: number;
  fromChannel: FallbackChannel;
  toChannel: FallbackChannel;
  onFailed: boolean;
  afterMinutes: number | null;
  onUnreachable: boolean;
  smsTemplates: Record<string, { dltTemplateId: string; text: string }>;
  /** Fix round 1: the wording (SMS: with its DLT template id) when the first message has no template name. */
  defaultTemplate: { dltTemplateId: string; text: string } | null;
  enabled: boolean;
};
export type FallbackAnswer = { items: FallbackRule[]; canChange: boolean };


/**
 * Settings › Sending › Fallback (M20-12): per brand, from one channel to another (WhatsApp → SMS…),
 * when to switch (failed, not delivered in N minutes, cannot be reached) and, for SMS, the DLT
 * template to use for a WhatsApp template. integrations:manage changes them (audited).
 */
export function FallbackCard(props: { initial: FallbackAnswer; brands: { id: string; name: string }[] }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState(props.initial);
  const [adding, setAdding] = useState(false);
  const brandName = (id: string) => props.brands.find((brand) => brand.id === id)?.name ?? '–';

  async function remove(rule: FallbackRule) {
    const answer = await api(`/v1/sending/fallback/${rule.id}`, { method: 'DELETE' });
    if (!answer.ok) return toast.show({ tone: 'error', message: answer.problem.message || t('sending.rules.saveFailed') });
    setData({ ...data, items: data.items.filter((item) => item.id !== rule.id) });
    toast.show({ tone: 'success', message: t('sending.fallback.removed') });
  }

  const when = (rule: FallbackRule) =>
    [rule.onFailed ? t('sending.fallback.whenFailed') : null, rule.afterMinutes ? t('sending.fallback.whenLate', { minutes: rule.afterMinutes }) : null, rule.onUnreachable ? t('sending.fallback.whenUnreachable') : null].filter(Boolean).join(' · ');
  const columns: GridColumn<FallbackRule>[] = [
    { id: 'brand', header: t('sending.fallback.brand'), mobile: 'subtitle', value: (row) => brandName(row.brandId) },
    { id: 'route', header: t('sending.fallback.route'), mobile: 'title', value: (row) => `${row.fromChannel}>${row.toChannel}`, render: (row) => t('sending.fallback.routeText', { from: t(`sending.fallback.channel.${row.fromChannel}` as MessageKey), to: t(`sending.fallback.channel.${row.toChannel}` as MessageKey) }) },
    { id: 'when', header: t('sending.fallback.when'), value: when },
    { id: 'status', header: t('sending.rules.title'), value: (row) => (row.enabled ? 'on' : 'off'), render: (row) => <StatusChip tone={row.enabled ? 'success' : 'neutral'}>{row.enabled ? t('sending.rules.on') : t('sending.rules.off')}</StatusChip> },
    ...(data.canChange ? [{ id: 'remove', header: '', value: () => '', render: (row: FallbackRule) => <Button onClick={() => void remove(row)}>{t('sending.fallback.remove')}</Button> }] : []),
  ];
  return (
    <Card
      title={t('sending.fallback.title')}
      icon="split"
      actions={
        data.canChange ? (
          <Button variant="primary" icon="add" onClick={() => setAdding(true)}>
            {t('sending.fallback.add')}
          </Button>
        ) : undefined
      }
    >
      <p className="settings-note">{t('sending.fallback.text')}</p>
      <DataGrid label={t('sending.fallback.title')} columns={columns} rows={data.items} rowKey={(row) => row.id} total={data.items.length} empty={t('sending.fallback.empty')} />
      {adding && (
        <FallbackSheet
          brands={props.brands}
          onClose={() => setAdding(false)}
          onSaved={(rule) => {
            setData({ ...data, items: [...data.items, rule] });
            setAdding(false);
            toast.show({ tone: 'success', message: t('sending.fallback.saved') });
          }}
        />
      )}
    </Card>
  );
}

function FallbackSheet(props: { brands: { id: string; name: string }[]; onClose: () => void; onSaved: (rule: FallbackRule) => void }) {
  const { t } = useI18n();
  const [brandId, setBrandId] = useState(props.brands[0]?.id ?? '');
  const [from, setFrom] = useState<FallbackChannel>('whatsapp');
  const [to, setTo] = useState<FallbackChannel>('sms');
  const [onFailed, setOnFailed] = useState(true);
  const [onUnreachable, setOnUnreachable] = useState(true);
  const [minutes, setMinutes] = useState('');
  const [template, setTemplate] = useState('');
  const [dlt, setDlt] = useState('');
  const [text, setText] = useState('');
  const [defaultDlt, setDefaultDlt] = useState('');
  const [defaultText, setDefaultText] = useState('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (minutes.trim() && !/^\d+$/.test(minutes.trim())) return setErrors({ afterMinutes: t('sending.rules.wholeNumber') });
    setBusy(true);
    const body = {
      brandId,
      fromChannel: from,
      toChannel: to,
      onFailed,
      onUnreachable,
      afterMinutes: minutes.trim() ? Number(minutes.trim()) : null,
      smsTemplates: to === 'sms' && template.trim() ? { [template.trim()]: { dltTemplateId: dlt.trim(), text: text.trim() } } : {},
      defaultTemplate: defaultText.trim() || defaultDlt.trim() ? { dltTemplateId: to === 'sms' ? defaultDlt.trim() : '', text: defaultText.trim() } : null,
    };
    const answer = await api<FallbackRule>('/v1/sending/fallback', { method: 'POST', body });
    setBusy(false);
    if (!answer.ok) return setErrors(fieldErrors(answer.problem));
    props.onSaved(answer.data);
  }

  const options = FALLBACK_CHANNELS.map((channel) => ({ value: channel, label: t(`sending.fallback.channel.${channel}` as MessageKey) }));
  return (
    <SideSheet
      open
      title={t('sending.fallback.add')}
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>{t('sending.fallback.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('sending.fallback.save')}
          </Button>
        </>
      }
    >
      <form className="settings-sheet-form" onSubmit={(event) => void submit(event)}>
        <SelectField label={t('sending.fallback.brand')} value={brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} error={errors.brandId} onChange={(event) => setBrandId(event.target.value)} />
        <SelectField label={t('sending.fallback.from')} value={from} options={options} error={errors.fromChannel} onChange={(event) => setFrom(event.target.value as FallbackChannel)} />
        <SelectField label={t('sending.fallback.to')} value={to} options={options} error={errors.toChannel} onChange={(event) => setTo(event.target.value as FallbackChannel)} />
        <CheckboxField label={t('sending.fallback.whenFailed')} checked={onFailed} onChange={(event) => setOnFailed(event.target.checked)} />
        <CheckboxField label={t('sending.fallback.whenUnreachable')} checked={onUnreachable} onChange={(event) => setOnUnreachable(event.target.checked)} />
        <TextField label={t('sending.fallback.minutes')} help={t('sending.fallback.minutesHelp')} inputMode="numeric" dir="ltr" value={minutes} error={errors.afterMinutes ?? errors.onFailed} onChange={(event) => setMinutes(event.target.value)} />
        {to === 'sms' && (
          <>
            <TextField label={t('sending.fallback.template')} help={t('sending.fallback.templateHelp')} dir="ltr" value={template} onChange={(event) => setTemplate(event.target.value)} />
            <TextField label={t('sending.fallback.dlt')} dir="ltr" value={dlt} onChange={(event) => setDlt(event.target.value)} />
            <TextField label={t('sending.fallback.smsText')} value={text} error={template ? errors[`smsTemplates.${template.trim()}`] : undefined} onChange={(event) => setText(event.target.value)} />
          </>
        )}
        <TextField label={t('sending.fallback.defaultText')} help={t('sending.fallback.defaultHelp')} value={defaultText} error={errors['defaultTemplate.text']} onChange={(event) => setDefaultText(event.target.value)} />
        {to === 'sms' && <TextField label={t('sending.fallback.defaultDlt')} dir="ltr" value={defaultDlt} error={errors['defaultTemplate.dltTemplateId']} onChange={(event) => setDefaultDlt(event.target.value)} />}
      </form>
    </SideSheet>
  );
}
