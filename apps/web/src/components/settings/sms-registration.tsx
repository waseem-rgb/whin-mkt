'use client';

import { Button, Card, DataGrid, FactList, type FactItem, type GridColumn, IconButton, SelectField, SideSheet, StatusChip, TextAreaField, TextField, type Tone, useToast } from '@whinora/whin-ui';
import { type FormEvent, useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { categoryKey, headerTypeKey, messageMoney, type RateCard, type SmsHeader } from '@/lib/broadcasts';
import type { MessagingBrand } from './messaging-settings';

const UAE_PREFIX = 'AD-';
const HEADER_TYPES: SmsHeader['type'][] = ['promotional', 'transactional', 'service'];
const ENTITY_TONES: Record<string, Tone> = { verified: 'success', not_verified: 'neutral', failed: 'error' };
// M20-03: a sender ID's registration.
const REGISTRATION_TONES: Record<string, Tone> = { approved: 'success', pending: 'warning', rejected: 'error', not_registered: 'neutral' };

type LocalEntity = { entityName: string; tradeLicence: string; status: 'not_verified' | 'verified' | 'failed'; checkedAt?: string };
export type SmsSenderSettings = { senderId?: string; dltEntityId?: string; dltHeaderId?: string; headers?: SmsHeader[]; localEntity?: LocalEntity };

type CardProps = { brand: MessagingBrand; canManage: boolean; timeZone: string; onChange: (brand: MessagingBrand) => void };

/**
 * M07-05 / M07-06: the SMS sender of a brand, by country. India: the DLT principal entity id and
 * each registered header with its type and DLT header id. UAE: the sender names (promotional ones
 * start AD-, at most 11 characters) and the local entity (trade licence), checked against the
 * register (mock on this computer). India's DLT fields are never shown for a UAE set-up.
 */
export function SmsSenderCard(props: CardProps) {
  const { t } = useI18n();
  const toast = useToast();
  const sender = props.brand.sms.sender as unknown as SmsSenderSettings;
  const country = props.brand.country;
  const [editing, setEditing] = useState(false);
  const [checking, setChecking] = useState(false);
  const headers = sender.headers?.length ? sender.headers : sender.senderId ? [{ name: sender.senderId, type: sender.senderId.toUpperCase().startsWith('AD-') ? 'promotional' : 'transactional', dltHeaderId: sender.dltHeaderId } as SmsHeader] : [];
  const facts: FactItem[] = [
    ...(country === 'IN' ? [{ id: 'entity', label: t('messaging.sender.dltEntityId'), value: sender.dltEntityId ?? t('messaging.notSet'), ltr: Boolean(sender.dltEntityId) }] : []),
    ...(country === 'AE'
      ? [
          {
            id: 'local',
            label: t('broadcasts.settings.localEntity'),
            value: sender.localEntity ? (
              <>
                <bdi>{`${sender.localEntity.entityName} · ${sender.localEntity.tradeLicence}`}</bdi> <StatusChip tone={ENTITY_TONES[sender.localEntity.status] ?? 'neutral'}>{t(`broadcasts.entity.${sender.localEntity.status.replace('_', '-')}` as 'broadcasts.entity.verified')}</StatusChip>
              </>
            ) : (
              t('messaging.notSet')
            ),
          },
        ]
      : []),
  ];
  async function verify() {
    setChecking(true);
    const answer = await api<MessagingBrand>(`/v1/messaging/channels/${props.brand.brand.id}/sms/local-entity/verify`, { method: 'POST' });
    setChecking(false);
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message });
      return;
    }
    props.onChange(answer.data);
    const status = (answer.data.sms.sender as unknown as SmsSenderSettings).localEntity?.status;
    toast.show({ tone: status === 'verified' ? 'success' : 'error', message: status === 'verified' ? t('broadcasts.settings.verified') : t('broadcasts.settings.notFound') });
  }
  async function registration(name: string, action: 'register' | 'approved' | 'rejected') {
    const answer = await api<MessagingBrand>(`/v1/messaging/channels/${props.brand.brand.id}/sms/sender-ids`, { method: 'POST', body: { name, action } });
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message });
      return;
    }
    props.onChange(answer.data);
    toast.show({ tone: 'success', message: t(`sending.senderId.done.${action}` as 'sending.senderId.done.register') });
  }
  const registrationColumn: GridColumn<SmsHeader> = {
    id: 'registration',
    header: t('sending.senderId.registration'),
    value: (row) => row.registration?.status ?? 'not_registered',
    render: (row) => {
      const status = row.registration?.status ?? 'not_registered';
      return (
        <span className="sms-registration">
          <StatusChip tone={REGISTRATION_TONES[status] ?? 'neutral'}>{t(`sending.senderId.status.${status === 'not_registered' ? 'notRegistered' : status}` as 'sending.senderId.status.approved')}</StatusChip>
          {props.canManage && status !== 'pending' && status !== 'approved' && (
            <Button onClick={() => void registration(row.name, 'register')}>{t('sending.senderId.register')}</Button>
          )}
          {props.canManage && status === 'pending' && (
            <>
              <Button onClick={() => void registration(row.name, 'approved')}>{t('sending.senderId.approve')}</Button>
              <Button onClick={() => void registration(row.name, 'rejected')}>{t('sending.senderId.reject')}</Button>
            </>
          )}
        </span>
      );
    },
  };
  const columns: GridColumn<SmsHeader>[] = [
    { id: 'name', header: t('broadcasts.settings.headerName'), mobile: 'title', value: (row) => row.name, render: (row) => <bdi dir="ltr">{row.name}</bdi> },
    { id: 'type', header: t('broadcasts.settings.headerType'), mobile: 'subtitle', value: (row) => row.type, render: (row) => t(headerTypeKey(row.type)) },
    ...(country === 'IN' ? [{ id: 'dlt', header: t('messaging.sender.dltHeaderId'), value: (row: SmsHeader) => row.dltHeaderId ?? '', render: (row: SmsHeader) => <bdi dir="ltr">{row.dltHeaderId ?? '–'}</bdi> }] : []),
    ...(country === 'AE' ? [registrationColumn] : []),
  ];
  return (
    <Card
      title={t('messaging.sender.title')}
      icon="phone"
      actions={
        props.canManage ? (
          <>
            {country === 'AE' && sender.localEntity && (
              <Button icon="refresh" loading={checking} onClick={() => void verify()}>
                {t('broadcasts.settings.verify')}
              </Button>
            )}
            <Button icon="edit" onClick={() => setEditing(true)}>
              {t('messaging.sender.edit')}
            </Button>
          </>
        ) : undefined
      }
    >
      {facts.length > 0 && <FactList facts={facts} />}
      <DataGrid label={t('broadcasts.settings.headers')} columns={columns} rows={headers} rowKey={(row) => row.name} total={headers.length} />
      <p className="muted settings-note">{country === 'AE' ? t('broadcasts.settings.aeHelp') : country === 'IN' ? t('messaging.sender.dltHelp') : t('broadcasts.settings.otherHelp')}</p>
      {country === 'AE' && sender.localEntity?.status !== 'verified' && <p className="muted settings-note">{t('broadcasts.settings.entityNeeded')}</p>}
      {editing && (
        <SmsSenderSheet
          {...props}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            props.onChange(next);
            setEditing(false);
            toast.show({ tone: 'success', message: t('messaging.sender.saved') });
          }}
        />
      )}
    </Card>
  );
}

function SmsSenderSheet(props: CardProps & { onClose: () => void; onSaved: (brand: MessagingBrand) => void }) {
  const { t } = useI18n();
  const country = props.brand.country;
  const current = props.brand.sms.sender as unknown as SmsSenderSettings;
  const [senderId, setSenderId] = useState(current.senderId ?? '');
  const [entityId, setEntityId] = useState(current.dltEntityId ?? '');
  const [headers, setHeaders] = useState<SmsHeader[]>(() => (current.headers?.length ? current.headers : current.senderId ? [{ name: current.senderId, type: 'transactional', dltHeaderId: current.dltHeaderId ?? '' }] : []));
  const [entityName, setEntityName] = useState(current.localEntity?.entityName ?? '');
  const [licence, setLicence] = useState(current.localEntity?.tradeLicence ?? '');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A new UAE name starts with the promotional prefix.
  const addHeader = () => setHeaders((list) => list.concat({ name: country === 'AE' ? UAE_PREFIX : '', type: 'promotional', dltHeaderId: '' }));
  const change = (index: number, patch: Partial<SmsHeader>) => setHeaders((list) => list.map((row, at) => (at === index ? { ...row, ...patch } : row)));

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const body: Record<string, unknown> = {
      ...(senderId.trim() ? { senderId: senderId.trim() } : {}),
      headers: headers.filter((row) => row.name.trim()).map((row) => ({ name: row.name.trim(), type: row.type, ...(country === 'IN' ? { dltHeaderId: (row.dltHeaderId ?? '').trim() } : {}) })),
      ...(country === 'IN' && entityId.trim() ? { dltEntityId: entityId.trim() } : {}),
      ...(country === 'AE' && (entityName.trim() || licence.trim()) ? { localEntity: { entityName: entityName.trim(), tradeLicence: licence.trim() } } : {}),
    };
    const answer = await api<MessagingBrand>(`/v1/messaging/channels/${props.brand.brand.id}/sms/sender`, { method: 'PUT', body });
    setBusy(false);
    if (!answer.ok) {
      setErrors(fieldErrors(answer.problem));
      setProblem(answer.problem.fields.length ? null : answer.problem.message || t('messaging.error'));
      return;
    }
    props.onSaved(answer.data);
  }

  return (
    <SideSheet
      open
      dirty
      size="lg"
      onClose={props.onClose}
      title={t('messaging.sender.sheet', { brand: props.brand.brand.name })}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('settings.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('settings.save')}
          </Button>
        </>
      )}
    >
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        {problem && (
          <p className="settings-problem" role="alert">
            {problem}
          </p>
        )}
        <TextField label={t('broadcasts.settings.defaultSender')} help={t('messaging.sender.senderIdHelp')} dir="ltr" maxLength={15} value={senderId} error={errors.senderId} onChange={(event) => setSenderId(event.target.value)} />
        {country === 'IN' && <TextField label={t('messaging.sender.dltEntityId')} dir="ltr" inputMode="numeric" maxLength={25} value={entityId} error={errors.dltEntityId} onChange={(event) => setEntityId(event.target.value)} />}
        <fieldset className="settings-fieldset">
          <legend>{t('broadcasts.settings.headers')}</legend>
          <p className="muted settings-note">{country === 'AE' ? t('broadcasts.settings.aeHeadersHelp') : t('broadcasts.settings.inHeadersHelp')}</p>
          {headers.map((row, index) => (
            <div className="settings-row" key={index}>
              <TextField label={t('broadcasts.settings.headerName')} dir="ltr" maxLength={15} value={row.name} error={errors[`headers[${index}].name`]} onChange={(event) => change(index, { name: event.target.value })} />
              <SelectField label={t('broadcasts.settings.headerType')} value={row.type} options={HEADER_TYPES.map((type) => ({ value: type, label: t(headerTypeKey(type)) }))} error={errors[`headers[${index}].type`]} onChange={(event) => change(index, { type: event.target.value as SmsHeader['type'] })} />
              {country === 'IN' && <TextField label={t('messaging.sender.dltHeaderId')} dir="ltr" maxLength={30} value={row.dltHeaderId ?? ''} error={errors[`headers[${index}].dltHeaderId`]} onChange={(event) => change(index, { dltHeaderId: event.target.value })} />}
              <IconButton icon="delete" label={t('broadcasts.settings.removeHeader', { name: row.name || '–' })} onClick={() => setHeaders((list) => list.filter((_, at) => at !== index))} />
            </div>
          ))}
          {errors.headers && <p className="settings-problem">{errors.headers}</p>}
          <Button icon="add" onClick={addHeader}>
            {t('broadcasts.settings.addHeader')}
          </Button>
        </fieldset>
        {country === 'AE' && (
          <fieldset className="settings-fieldset">
            <legend>{t('broadcasts.settings.localEntity')}</legend>
            <p className="muted settings-note">{t('broadcasts.settings.entityHelp')}</p>
            <TextField label={t('broadcasts.settings.entityName')} maxLength={120} value={entityName} error={errors['localEntity.entityName']} onChange={(event) => setEntityName(event.target.value)} />
            <TextField label={t('broadcasts.settings.tradeLicence')} dir="ltr" maxLength={30} value={licence} error={errors['localEntity.tradeLicence']} onChange={(event) => setLicence(event.target.value)} />
          </fieldset>
        )}
      </form>
    </SideSheet>
  );
}

// ---------------------------------------------------------------- India: DLT content templates

type DltTemplate = { id: string; name: string; language: string; category: string; approvedVersion: number | null; text: string | null; dltTemplateId: string | null; registeredText: string | null; variables: number; matches: boolean | null };

/** M07-05: each SMS template's DLT content template id and its registered wording ({#var#}), and whether the approved text fits it. */
export function DltTemplatesCard(props: { brandId: string; brandName: string; canManage: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<DltTemplate[] | null>(null);
  const [editing, setEditing] = useState<DltTemplate | null>(null);
  useEffect(() => {
    let live = true;
    void api<{ items: DltTemplate[] }>(`/v1/messaging/channels/${props.brandId}/sms/dlt-templates`).then((answer) => {
      if (live) setItems(answer.ok ? answer.data.items : []);
    });
    return () => {
      live = false;
    };
  }, [props.brandId]);
  const columns: GridColumn<DltTemplate>[] = [
    { id: 'name', header: t('broadcasts.dltCard.template'), mobile: 'title', value: (row) => row.name, render: (row) => <bdi>{row.name}</bdi> },
    { id: 'id', header: t('broadcasts.dltCard.id'), mobile: 'subtitle', value: (row) => row.dltTemplateId ?? '', render: (row) => <bdi dir="ltr">{row.dltTemplateId ?? t('broadcasts.dlt.missing')}</bdi> },
    { id: 'registered', header: t('broadcasts.dltCard.registered'), value: (row) => row.registeredText ?? '', render: (row) => <bdi dir="ltr">{row.registeredText ?? '–'}</bdi>, desktopOnly: true },
    {
      id: 'matches',
      header: t('broadcasts.dltCard.matches'),
      value: (row) => String(row.matches),
      render: (row) => (row.matches === null ? '–' : <StatusChip tone={row.matches ? 'success' : 'error'}>{row.matches ? t('broadcasts.dltCard.yes') : t('broadcasts.dltCard.no')}</StatusChip>),
    },
    ...(props.canManage ? [{ id: 'edit', header: '', value: () => '', render: (row: DltTemplate) => <IconButton icon="edit" label={t('broadcasts.dltCard.edit', { name: row.name })} onClick={() => setEditing(row)} /> }] : []),
  ];
  return (
    <Card title={t('broadcasts.dltCard.title')} icon="document">
      <p className="muted settings-note">{t('broadcasts.dltCard.intro')}</p>
      <DataGrid label={t('broadcasts.dltCard.title')} columns={columns} rows={items ?? []} rowKey={(row) => row.id} total={items?.length ?? 0} />
      {editing && (
        <DltSheet
          template={editing}
          brandName={props.brandName}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            setItems((list) => (list ?? []).map((row) => (row.id === next.id ? next : row)));
            setEditing(null);
            toast.show({ tone: next.matches === false ? 'error' : 'success', message: next.matches === false ? t('broadcasts.dltCard.savedMismatch') : t('broadcasts.dltCard.saved') });
          }}
        />
      )}
    </Card>
  );
}

function DltSheet(props: { template: DltTemplate; brandName: string; onClose: () => void; onSaved: (template: DltTemplate) => void }) {
  const { t } = useI18n();
  const [id, setId] = useState(props.template.dltTemplateId ?? '');
  const [text, setText] = useState(props.template.registeredText ?? '');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const answer = await api<DltTemplate>(`/v1/messaging/dlt-templates/${props.template.id}`, { method: 'PUT', body: { dltTemplateId: id.trim(), registeredText: text } });
    setBusy(false);
    if (!answer.ok) {
      setErrors(fieldErrors(answer.problem));
      return;
    }
    props.onSaved(answer.data);
  }
  return (
    <SideSheet
      open
      dirty
      onClose={props.onClose}
      title={t('broadcasts.dltCard.sheet', { name: props.template.name })}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('settings.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('settings.save')}
          </Button>
        </>
      )}
    >
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        <FactList facts={[{ id: 'text', label: t('broadcasts.dltCard.approvedText'), value: <bdi>{props.template.text ?? '–'}</bdi> }]} />
        <TextField label={t('broadcasts.dltCard.id')} dir="ltr" inputMode="numeric" maxLength={25} value={id} error={errors.dltTemplateId} onChange={(event) => setId(event.target.value)} />
        <TextAreaField label={t('broadcasts.dltCard.registered')} help={t('broadcasts.dltCard.registeredHelp')} dir="ltr" rows={4} maxLength={2000} value={text} error={errors.registeredText} onChange={(event) => setText(event.target.value)} />
      </form>
    </SideSheet>
  );
}

// ---------------------------------------------------------------- WhatsApp: the rate card

/** M07-03: Meta's price per message by country and category, its source and when it was synced; Sync now (mock here). */
export function RateCardCard(props: { canManage: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [card, setCard] = useState<RateCard | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void api<RateCard>('/v1/messaging/rate-card').then((answer) => {
      if (live && answer.ok) setCard(answer.data);
    });
    return () => {
      live = false;
    };
  }, []);
  async function sync() {
    setBusy(true);
    const answer = await api<RateCard>('/v1/messaging/rate-card/sync', { method: 'POST' });
    setBusy(false);
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message });
      return;
    }
    setCard(answer.data);
    toast.show({ tone: 'success', message: t('broadcasts.rateCard.synced') });
  }
  type Row = RateCard['items'][number];
  const columns: GridColumn<Row>[] = [
    { id: 'country', header: t('messaging.rates.country'), mobile: 'title', value: (row) => row.country, render: (row) => <span className="ltr">{row.country}</span> },
    { id: 'category', header: t('broadcasts.rateCard.category'), mobile: 'subtitle', value: (row) => row.category, render: (row) => t(categoryKey(row.category)) },
    { id: 'price', header: t('broadcasts.rateCard.price'), value: (row) => row.price, render: (row) => <bdi dir="ltr">{messageMoney(row.price, row.currency)}</bdi>, align: 'end' },
  ];
  return (
    <Card
      title={t('broadcasts.rateCard.title')}
      icon="percent"
      actions={
        props.canManage ? (
          <Button icon="refresh" loading={busy} onClick={() => void sync()}>
            {t('broadcasts.rateCard.sync')}
          </Button>
        ) : undefined
      }
    >
      <p className="muted settings-note">
        {card?.syncedAt
          ? t('broadcasts.rateCard.state', { source: card.source === 'mock' ? t('broadcasts.rateCard.sourceMock') : t('broadcasts.rateCard.sourceMeta'), when: formatDateTime(t, card.syncedAt, props.timeZone) })
          : t('broadcasts.rateCard.never')}
      </p>
      <DataGrid label={t('broadcasts.rateCard.title')} columns={columns} rows={card?.items ?? []} rowKey={(row) => `${row.country}:${row.category}`} total={card?.items.length ?? 0} />
      <p className="muted settings-note">{t('broadcasts.rateCard.note')}</p>
    </Card>
  );
}
