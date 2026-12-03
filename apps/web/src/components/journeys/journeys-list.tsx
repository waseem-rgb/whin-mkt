'use client';

import { Button, DataGrid, EmptyState, Modal, PageHeader, SelectField, SideSheet, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type JourneyDetail, type JourneyOptions, type JourneySettings, type JourneySummary, STATUS_TONE } from '@/lib/journeys';
import { JourneyAiDraft } from './journey-ai-draft';
import { triggerLabel } from './journey-text';

/** Journeys (M09): every journey of the brands the person sees, with its counts; New journey; settings. */
export function JourneysList(props: { items: JourneySummary[]; options: JourneyOptions; settings: JourneySettings; canEdit: boolean; canDraft?: boolean; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [brandId, setBrandId] = useState(props.options.brands[0]?.id ?? '');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const errors = fieldErrors(problem);

  async function create() {
    setBusy(true);
    setProblem(null);
    const result = await api<JourneyDetail>('/v1/journeys', { method: 'POST', body: { brandId, name, description } });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem);
    router.push(`/journeys/${result.data.id}`);
  }

  const actions = (
    <>
      <Button icon="list" onClick={() => router.push('/journeys/starters')}>
        {t('journeys.list.starters')}
      </Button>
      <Button icon="settings" onClick={() => setSettingsOpen(true)}>
        {t('journeys.list.settings')}
      </Button>
      {props.canEdit && props.options.brands.length > 0 && (
        <Button variant="primary" icon="add" onClick={() => setOpen(true)}>
          {t('journeys.list.new')}
        </Button>
      )}
    </>
  );

  return (
    <>
      <PageHeader title={t('journeys.title')} subtitle={t('journeys.subtitle')} count={props.items.length} actions={actions} />
      {props.canDraft && props.options.brands.length > 0 && <JourneyAiDraft options={props.options} />}
      {props.items.length === 0 ? (
        <EmptyState title={t('journeys.list.emptyTitle')} text={t('journeys.list.emptyText')} />
      ) : (
        <DataGrid
          label={t('journeys.title')}
          rows={props.items}
          rowKey={(row) => row.id}
          onRowOpen={(row) => router.push(`/journeys/${row.id}`)}
          columns={[
            { id: 'name', header: t('journeys.col.name'), value: (row) => row.name, render: (row) => <Link href={`/journeys/${row.id}`}><bdi>{row.name}</bdi></Link>, mobile: 'title', sortable: true },
            { id: 'brand', header: t('journeys.col.brand'), value: (row) => row.brand.name, mobile: 'subtitle', sortable: true },
            { id: 'origin', header: t('journeys.col.origin'), value: (row) => t(`journeys.origin.${row.origin}` as MessageKey), desktopOnly: true },
            {
              id: 'status',
              header: t('journeys.col.status'),
              value: (row) => t(`journeys.status.${row.status}` as MessageKey),
              render: (row) => <StatusChip tone={STATUS_TONE[row.status]}>{t(`journeys.status.${row.status}` as MessageKey)}</StatusChip>,
              mobile: true,
            },
            { id: 'trigger', header: t('journeys.col.trigger'), value: (row) => triggerLabel(t, row.trigger.kind), desktopOnly: true },
            { id: 'steps', header: t('journeys.col.steps'), value: (row) => row.steps, align: 'end', desktopOnly: true },
            { id: 'active', header: t('journeys.col.active'), value: (row) => row.counts.active, align: 'end', sortable: true, mobile: true },
            { id: 'completed', header: t('journeys.col.completed'), value: (row) => row.counts.completed, align: 'end', sortable: true },
            { id: 'goal', header: t('journeys.col.goalMet'), value: (row) => row.counts.goalMet, align: 'end', desktopOnly: true },
            { id: 'updated', header: t('journeys.col.updated'), value: (row) => formatDateTime(t, row.updatedAt, props.timeZone), desktopOnly: true },
          ]}
        />
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('journeys.list.new')}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('journeys.cancel')}</Button>
            <Button variant="primary" loading={busy} onClick={() => void create()}>
              {t('journeys.list.create')}
            </Button>
          </>
        }
      >
        <div className="journey-stack">
          <SelectField label={t('journeys.field.brand')} required value={brandId} error={errors.brandId} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
          <TextField label={t('journeys.field.name')} required value={name} error={errors.name} maxLength={120} onChange={(event) => setName(event.target.value)} />
          <TextAreaField label={t('journeys.field.description')} value={description} maxLength={500} onChange={(event) => setDescription(event.target.value)} />
          <p className="muted">{t('journeys.list.createHelp')}</p>
        </div>
      </Modal>
      {settingsOpen && <SettingsSheet initial={props.settings} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}

/** Journey settings: the frequency cap across journeys and the webhook allow-list (company:edit). */
function SettingsSheet(props: { initial: JourneySettings; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [capMessages, setCapMessages] = useState(String(props.initial.capMessages));
  const [capDays, setCapDays] = useState(String(props.initial.capDays));
  const [hosts, setHosts] = useState(props.initial.webhookHosts.join('\n'));
  const [last4, setLast4] = useState(props.initial.webhookSecretLast4);
  const [secret, setSecret] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);
  const readOnly = !props.initial.canEdit;

  async function save() {
    setBusy(true);
    setProblem(null);
    const webhookHosts = hosts.split(/\s+/).map((host) => host.trim()).filter(Boolean);
    const result = await api<JourneySettings>('/v1/journeys/settings', { method: 'PUT', body: { capMessages: Number(capMessages), capDays: Number(capDays), webhookHosts } });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem);
    toast.show({ tone: 'success', message: t('journeys.settings.savedToast') });
    router.refresh();
    props.onClose();
  }

  async function rotate() {
    const result = await api<{ secret: string; last4: string }>('/v1/journeys/settings/webhook-secret', { method: 'POST' });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setSecret(result.data.secret);
    setLast4(result.data.last4);
  }

  const hostError = Object.entries(errors).find(([field]) => field.startsWith('webhookHosts'))?.[1];
  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={t('journeys.settings.title')}
      footer={
        readOnly ? (
          <Button onClick={props.onClose}>{t('journeys.close')}</Button>
        ) : (
          <>
            <Button onClick={props.onClose}>{t('journeys.cancel')}</Button>
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {t('journeys.save')}
            </Button>
          </>
        )
      }
    >
      <div className="journey-stack">
        {readOnly && <p className="muted">{t('journeys.settings.readOnly')}</p>}
        <h3>{t('journeys.settings.cap')}</h3>
        <div className="journey-grid">
          <TextField label={t('journeys.settings.capMessages')} inputMode="numeric" value={capMessages} error={errors.capMessages} disabled={readOnly} onChange={(event) => setCapMessages(event.target.value)} />
          <TextField label={t('journeys.settings.capDays')} inputMode="numeric" value={capDays} error={errors.capDays} disabled={readOnly} onChange={(event) => setCapDays(event.target.value)} />
        </div>
        <p className="muted">{t('journeys.settings.capHelp')}</p>
        <TextAreaField label={t('journeys.settings.hosts')} value={hosts} error={hostError} disabled={readOnly} dir="ltr" onChange={(event) => setHosts(event.target.value)} />
        <p className="muted">{t('journeys.settings.hostsHelp')}</p>
        <h3>{t('journeys.settings.secret')}</h3>
        <p>{last4 ? t('journeys.api.endsWith', { last4 }) : t('journeys.api.noSecret')}</p>
        {secret && (
          <p className="journey-secret">
            <code dir="ltr">{secret}</code>
            <span className="muted">{t('journeys.api.secretShown')}</span>
          </p>
        )}
        {!readOnly && (
          <Button icon="refresh" onClick={() => void rotate()}>
            {t('journeys.api.rotate')}
          </Button>
        )}
      </div>
    </SideSheet>
  );
}
