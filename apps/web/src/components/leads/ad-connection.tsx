'use client';

import { Button, Card, CheckboxField, FactList, Fieldset, SelectField, StatusChip, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { AD_LEAD_FIELDS, type AdConnectionDetail, type AdPreview, CONSENT_PURPOSES, HEALTH_TONE, type IngestCounts } from '@/lib/ad-leads';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { useCodeText } from './ad-leads';

/**
 * M08-06: one ad lead form connection. Its health (status, last lead, last error, errors in the
 * last 24 hours, the latest deliveries and backfills), "Send test lead" (mock), "Poll now", pause
 * and archive, and the field mapping with its consent questions and a preview on sample values.
 */
export function AdConnectionView(props: { connection: AdConnectionDetail; preview: AdPreview | null; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const codeText = useCodeText();
  const [item, setItem] = useState(props.connection);
  const [busy, setBusy] = useState<string | null>(null);
  const edit = item.canEdit;

  async function reload() {
    const result = await api<AdConnectionDetail>(`/v1/ad-leads/connections/${item.id}`);
    if (result.ok) setItem(result.data);
  }

  async function run(key: string, path: string, body: unknown, done: (data: IngestCounts) => string) {
    setBusy(key);
    const result = await api<IngestCounts>(path, { method: 'POST', body });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: result.data.errors ? 'error' : 'success', message: done(result.data) });
    await reload();
  }

  async function setStatus(status: 'active' | 'paused' | 'archived') {
    setBusy(status);
    const result = await api(`/v1/ad-leads/connections/${item.id}`, { method: 'PUT', body: { status } });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    if (status === 'archived') {
      router.push('/settings/ad-leads');
      return;
    }
    await reload();
  }

  const counts = (data: IngestCounts) => t('adleads.counts', { created: data.created, updated: data.updated, repeat: data.repeat, errors: data.errors });

  return (
    <div className="leads-settings">
      <header className="leads-settings-head">
        <Link href="/settings/ad-leads">{t('adleads.back')}</Link>
        <h1>{item.name}</h1>
        <div className="lead-head-chips">
          <StatusChip tone={HEALTH_TONE[item.health]}>{t(`adleads.health.${item.health}` as MessageKey)}</StatusChip>
          <StatusChip tone="neutral">{t(`adleads.mode.${item.mode}` as MessageKey)}</StatusChip>
        </div>
        {!edit && <p className="muted">{t('adleads.readOnly')}</p>}
      </header>

      <Card title={t('adleads.healthTitle')}>
        <FactList
          facts={[
            { id: 'platform', label: t('adleads.platformLabel'), value: t(`adleads.platform.${item.platform}` as MessageKey) },
            { id: 'brand', label: t('adleads.brand'), value: item.brand.name },
            { id: 'account', label: t(`adleads.account.${item.platform}` as MessageKey), value: item.accountRef, ltr: true },
            { id: 'url', label: t('adleads.webhookUrl'), value: item.url, ltr: true },
            { id: 'secret', label: t(`adleads.secretLabel.${item.platform}` as MessageKey), value: t('adleads.endsIn', { last4: item.secretLast4 }) },
            { id: 'received', label: t('adleads.receivedLabel'), value: String(item.received) },
            { id: 'lastLead', label: t('adleads.lastLeadLabel'), value: item.lastLeadAt ? formatDateTime(t, item.lastLeadAt, props.timeZone) : t('adleads.never') },
            { id: 'lastError', label: t('adleads.lastErrorLabel'), value: item.lastError ? `${codeText(item.lastError.code)}${item.lastError.at ? ` (${formatDateTime(t, item.lastError.at, props.timeZone)})` : ''}` : t('adleads.noErrors') },
            { id: 'signatureFailures', label: t('adleads.signatureFailuresLabel'), value: item.signatureFailures?.count ? `${item.signatureFailures.count}${item.signatureFailures.lastAt ? ` (${formatDateTime(t, item.signatureFailures.lastAt, props.timeZone)})` : ''}` : '0' },
            { id: 'errors24h', label: t('adleads.errors24h'), value: String(item.errors24h) },
            { id: 'polled', label: t('adleads.lastPolled'), value: item.lastPolledAt ? formatDateTime(t, item.lastPolledAt, props.timeZone) : t('adleads.never') },
          ]}
        />
        {edit && (
          <div className="leads-source-actions">
            {item.canTest && (
              <>
                <Button size="sm" icon="submit" disabled={item.status !== 'active'} loading={busy === 'test'} onClick={() => void run('test', `/v1/ad-leads/connections/${item.id}/test`, {}, (data) => (data.created ? t('adleads.testDone') : counts(data)))}>
                  {t('adleads.sendTest')}
                </Button>
                <Button size="sm" disabled={item.status !== 'active'} loading={busy === 'lost'} onClick={() => void run('lost', `/v1/ad-leads/connections/${item.id}/test`, { lostWebhook: true }, () => t('adleads.lostDone'))}>
                  {t('adleads.sendLost')}
                </Button>
              </>
            )}
            <Button size="sm" disabled={item.status !== 'active'} loading={busy === 'poll'} onClick={() => void run('poll', `/v1/ad-leads/connections/${item.id}/poll`, undefined, counts)}>
              {t('adleads.pollNow')}
            </Button>
            <Button size="sm" loading={busy === 'paused' || busy === 'active'} onClick={() => void setStatus(item.status === 'active' ? 'paused' : 'active')}>
              {item.status === 'active' ? t('adleads.pause') : t('adleads.resume')}
            </Button>
            <Button size="sm" icon="delete" loading={busy === 'archived'} onClick={() => void setStatus('archived')}>
              {t('adleads.archive')}
            </Button>
          </div>
        )}
      </Card>

      <Mapping connection={item} preview={props.preview} onSaved={(saved) => setItem({ ...item, ...saved })} />

      <Card title={t('adleads.logTitle')}>
        {item.log.length === 0 ? (
          <p className="muted">{t('adleads.noLog')}</p>
        ) : (
          <table className="leads-calls">
            <thead>
              <tr>
                <th scope="col">{t('adleads.col.when')}</th>
                <th scope="col">{t('adleads.col.what')}</th>
                <th scope="col">{t('adleads.col.via')}</th>
                <th scope="col">{t('adleads.col.platformLead')}</th>
                <th scope="col">{t('adleads.col.consents')}</th>
              </tr>
            </thead>
            <tbody>
              {item.log.map((entry) => (
                <tr key={entry.id}>
                  <td>{formatDateTime(t, entry.at, props.timeZone)}</td>
                  <td>
                    <StatusChip tone={entry.kind === 'error' ? 'error' : entry.kind === 'poll' ? 'info' : 'success'}>{t(`adleads.kind.${entry.kind}` as MessageKey)}</StatusChip>{' '}
                    {entry.leadId ? <Link href={`/leads/${entry.leadId}`}>{codeText(entry.outcome)}</Link> : codeText(entry.outcome)}
                  </td>
                  <td>{t(`adleads.via.${entry.via}` as MessageKey)}</td>
                  <td className="ltr">{entry.platformLeadId ?? '—'}</td>
                  <td>{entry.kind === 'lead' ? String(entry.consents) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

/** The field mapping and consent questions, with a preview on the platform's sample lead. */
function Mapping(props: { connection: AdConnectionDetail; preview: AdPreview | null; onSaved: (saved: Partial<AdConnectionDetail>) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const codeText = useCodeText();
  const edit = props.connection.canEdit;
  const [mapping, setMapping] = useState<Record<string, string>>(props.connection.mapping);
  const [consentMap, setConsentMap] = useState<Record<string, string[]>>(props.connection.consentMap);
  const [preview, setPreview] = useState<AdPreview | null>(props.preview);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const errors = fieldErrors(problem);
  const fieldNames = [...new Set([...(props.preview?.platformFields.map((field) => field.name) ?? []), ...Object.values(props.connection.mapping)])];
  const questions = [...new Set([...(props.preview?.consents.map((item) => item.key) ?? []), ...Object.keys(props.connection.consentMap)])];
  const words = new Map(props.preview?.consents.map((item) => [item.key, item.text]) ?? []);
  const body = () => ({ mapping: Object.fromEntries(Object.entries(mapping).filter(([, value]) => value)), consentMap });

  async function show() {
    setBusy('preview');
    setProblem(null);
    const result = await api<AdPreview>(`/v1/ad-leads/connections/${props.connection.id}/preview`, { method: 'POST', body: body() });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setPreview(result.data);
  }

  async function save() {
    setBusy('save');
    setProblem(null);
    const result = await api<AdConnectionDetail>(`/v1/ad-leads/connections/${props.connection.id}`, { method: 'PUT', body: body() });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    props.onSaved({ mapping: result.data.mapping, consentMap: result.data.consentMap });
    toast.show({ tone: 'success', message: t('adleads.saved') });
  }

  return (
    <Card title={t('adleads.mappingTitle')}>
      <p className="muted">{t('adleads.mappingHelp')}</p>
      <div className="leads-grid">
        {AD_LEAD_FIELDS.map((field) => (
          <SelectField
            key={field}
            label={t(`adleads.field.${field}` as MessageKey)}
            disabled={!edit}
            error={errors[`mapping.${field}`]}
            value={mapping[field] ?? ''}
            options={[{ value: '', label: t('adleads.notMapped') }, ...fieldNames.map((name) => ({ value: name, label: name }))]}
            onChange={(event) => setMapping({ ...mapping, [field]: event.target.value })}
          />
        ))}
      </div>
      <h3>{t('adleads.consentTitle')}</h3>
      <p className="muted">{t('adleads.consentHelp')}</p>
      {questions.length === 0 && <p className="muted">{t('adleads.noQuestions')}</p>}
      {questions.map((key) => (
        <Fieldset key={key} legend={words.get(key) ? `${words.get(key)} (${key})` : key}>
          {CONSENT_PURPOSES.map((purpose) => {
            const list = consentMap[key] ?? [];
            return (
              <CheckboxField
                key={purpose}
                label={t(`adleads.purpose.${purpose}` as MessageKey)}
                disabled={!edit}
                checked={list.includes(purpose)}
                onChange={(event) => setConsentMap({ ...consentMap, [key]: event.target.checked ? [...list, purpose] : list.filter((item) => item !== purpose) })}
              />
            );
          })}
        </Fieldset>
      ))}
      <div className="leads-source-actions">
        <Button loading={busy === 'preview'} onClick={() => void show()}>
          {t('adleads.preview')}
        </Button>
        {edit && (
          <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>
            {t('adleads.saveMapping')}
          </Button>
        )}
      </div>
      {preview && (
        <section aria-label={t('adleads.previewTitle')} className="leads-stack">
          <h3>{t('adleads.previewTitle')}</h3>
          <p className="muted">{t('adleads.previewHelp')}</p>
          <FactList facts={AD_LEAD_FIELDS.filter((field) => preview.mapped[field]).map((field) => ({ id: field, label: t(`adleads.field.${field}` as MessageKey), value: preview.mapped[field] }))} />
          <ul className="leads-consents">
            {preview.consents.map((item) => (
              <li key={item.key}>
                <StatusChip tone={item.recorded ? 'success' : 'neutral'}>{item.recorded ? t('adleads.consentRecorded') : t('adleads.consentNotRecorded')}</StatusChip> {item.text || item.key}
                {item.purposes.length > 0 && ` · ${item.purposes.map((purpose) => t(`adleads.purpose.${purpose}` as MessageKey)).join(', ')}`}
                {!item.ticked && ` · ${codeText('not_ticked')}`}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  );
}
