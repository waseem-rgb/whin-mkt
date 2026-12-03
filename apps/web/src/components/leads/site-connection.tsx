'use client';

import { Button, Card, FactList, Modal, SelectField, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { codeKey, HEALTH_TONE } from '@/lib/ad-leads';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type CsvPreview, fileToBase64 } from '@/lib/leads';
import type { ParseResult, SiteConnectionDetail, SiteCounts } from '@/lib/site-leads';
import { useSiteCodeText } from './site-leads';

/**
 * M08-07: one lead site connection. Its health (status, last lead, last error, errors in the last
 * 24 hours, the latest enquiries), "Send test enquiry" (on this computer only), pause and archive,
 * the "paste an email" box (try the parser; save it as a lead) and a CSV upload with the saved
 * column mapping.
 */
export function SiteConnectionView(props: { connection: SiteConnectionDetail; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const codeText = useSiteCodeText();
  const [item, setItem] = useState(props.connection);
  const [busy, setBusy] = useState<string | null>(null);
  const edit = item.canEdit;

  async function reload() {
    const result = await api<SiteConnectionDetail>(`/v1/site-leads/connections/${item.id}`);
    if (result.ok) setItem(result.data);
  }

  async function test() {
    setBusy('test');
    const result = await api<SiteCounts>(`/v1/site-leads/connections/${item.id}/test`, { method: 'POST', body: {} });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      await reload();
      return;
    }
    toast.show({ tone: result.data.errors ? 'error' : 'success', message: result.data.created ? t('sites.testDone') : t('adleads.counts', { created: result.data.created, updated: result.data.updated, repeat: result.data.repeat, errors: result.data.errors }) });
    await reload();
  }

  async function setStatus(status: 'active' | 'paused' | 'archived') {
    setBusy(status);
    const result = await api(`/v1/site-leads/connections/${item.id}`, { method: 'PUT', body: { status } });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    if (status === 'archived') {
      router.push('/settings/lead-sites');
      return;
    }
    await reload();
  }

  return (
    <div className="leads-settings">
      <header className="leads-settings-head">
        <Link href="/settings/lead-sites">{t('sites.back')}</Link>
        <h1>{item.name}</h1>
        <div className="lead-head-chips">
          <StatusChip tone={HEALTH_TONE[item.health]}>{t(`adleads.health.${item.health}` as MessageKey)}</StatusChip>
          <StatusChip tone="warning">{t('sites.toConfirm')}</StatusChip>
        </div>
        {!edit && <p className="muted">{t('sites.readOnly')}</p>}
      </header>

      <Card title={t('sites.healthTitle')}>
        <FactList
          facts={[
            { id: 'site', label: t('sites.site'), value: item.siteLabel },
            { id: 'brand', label: t('sites.brand'), value: item.brand.name },
            { id: 'method', label: t('sites.methodLabel'), value: t(`sites.method.${item.method}` as MessageKey) },
            { id: 'address', label: t('sites.inboundAddress'), value: item.inboundAddress, ltr: true },
            { id: 'url', label: t('sites.webhookUrl'), value: item.url, ltr: true },
            { id: 'secret', label: t('sites.secret'), value: t('adleads.endsIn', { last4: item.secretLast4 }) },
            { id: 'basis', label: t('sites.basisLabel'), value: t(`sites.basis.${codeKey(item.defaultBasis)}` as MessageKey) },
            { id: 'received', label: t('adleads.receivedLabel'), value: String(item.received) },
            { id: 'lastLead', label: t('adleads.lastLeadLabel'), value: item.lastLeadAt ? formatDateTime(t, item.lastLeadAt, props.timeZone) : t('adleads.never') },
            { id: 'lastError', label: t('adleads.lastErrorLabel'), value: item.lastError ? `${codeText(item.lastError.code)}${item.lastError.at ? ` (${formatDateTime(t, item.lastError.at, props.timeZone)})` : ''}` : t('adleads.noErrors') },
            { id: 'signatureFailures', label: t('adleads.signatureFailuresLabel'), value: item.signatureFailures?.count ? `${item.signatureFailures.count}${item.signatureFailures.lastAt ? ` (${formatDateTime(t, item.signatureFailures.lastAt, props.timeZone)})` : ''}` : '0' },
            { id: 'errors24h', label: t('adleads.errors24h'), value: String(item.errors24h) },
          ]}
        />
        {edit && (
          <div className="leads-source-actions">
            {item.canTest && (
              <Button size="sm" icon="submit" disabled={item.status !== 'active'} loading={busy === 'test'} onClick={() => void test()}>
                {t('sites.sendTest')}
              </Button>
            )}
            <Button size="sm" loading={busy === 'paused' || busy === 'active'} onClick={() => void setStatus(item.status === 'active' ? 'paused' : 'active')}>
              {item.status === 'active' ? t('adleads.pause') : t('adleads.resume')}
            </Button>
            <Button size="sm" icon="delete" loading={busy === 'archived'} onClick={() => void setStatus('archived')}>
              {t('adleads.archive')}
            </Button>
          </div>
        )}
      </Card>

      <PasteBox connection={item} onSaved={() => void reload()} />
      {item.canImport && <CsvCard connection={item} onDone={() => void reload()} />}

      <Card title={t('sites.logTitle')}>
        {item.log.length === 0 ? (
          <p className="muted">{t('adleads.noLog')}</p>
        ) : (
          <table className="leads-calls">
            <thead>
              <tr>
                <th scope="col">{t('adleads.col.when')}</th>
                <th scope="col">{t('adleads.col.what')}</th>
                <th scope="col">{t('adleads.col.via')}</th>
                <th scope="col">{t('sites.col.enquiry')}</th>
                <th scope="col">{t('sites.col.listing')}</th>
                <th scope="col">{t('sites.col.consent')}</th>
              </tr>
            </thead>
            <tbody>
              {item.log.map((entry) => (
                <tr key={entry.id}>
                  <td>{formatDateTime(t, entry.at, props.timeZone)}</td>
                  <td>
                    <StatusChip tone={entry.kind === 'error' ? 'error' : 'success'}>{t(`sites.kind-log.${entry.kind}` as MessageKey)}</StatusChip>{' '}
                    {entry.leadId ? <Link href={`/leads/${entry.leadId}`}>{codeText(entry.outcome)}</Link> : codeText(entry.outcome)}
                  </td>
                  <td>{t(`sites.via.${entry.via}` as MessageKey)}</td>
                  <td className="ltr">{entry.enquiryId ?? '—'}</td>
                  <td>{entry.listing ?? '—'}</td>
                  <td>{entry.kind === 'lead' ? (entry.consent ? t('sites.consentStated') : t('sites.consentNone')) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

/** "Paste an email": try the site's parser on a notification email, then (Owners) save it as a lead. */
function PasteBox(props: { connection: SiteConnectionDetail; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const codeText = useSiteCodeText();
  const [email, setEmail] = useState({ from: '', subject: '', text: '' });
  const [result, setResult] = useState<ParseResult | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const errors = fieldErrors(problem);

  async function send(save: boolean) {
    setBusy(save ? 'save' : 'try');
    setProblem(null);
    const answer = await api<ParseResult>(`/v1/site-leads/connections/${props.connection.id}/parse`, { method: 'POST', body: { ...email, save } });
    setBusy(null);
    if (!answer.ok) {
      setProblem(answer.problem);
      if (!answer.problem.fields.length) toast.show({ tone: 'error', message: answer.problem.message });
      if (save) props.onSaved();
      return;
    }
    setResult(answer.data);
    if (save && answer.data.outcome) {
      toast.show({ tone: 'success', message: codeText(answer.data.outcome) });
      props.onSaved();
    }
  }

  return (
    <Card title={t('sites.pasteTitle')}>
      <p className="muted">{t('sites.pasteHelp')}</p>
      <div className="leads-stack">
        <TextField label={t('sites.from')} dir="ltr" maxLength={200} value={email.from} onChange={(event) => setEmail({ ...email, from: event.target.value })} />
        <TextField label={t('sites.subject')} maxLength={300} value={email.subject} onChange={(event) => setEmail({ ...email, subject: event.target.value })} />
        <TextAreaField label={t('sites.body')} required rows={8} error={errors.text} value={email.text} onChange={(event) => setEmail({ ...email, text: event.target.value })} />
      </div>
      <div className="leads-source-actions">
        <Button size="sm" onClick={() => setEmail(props.connection.sample)}>
          {t('sites.useSample')}
        </Button>
        <Button size="sm" loading={busy === 'try'} disabled={!email.text.trim()} onClick={() => void send(false)}>
          {t('sites.tryParse')}
        </Button>
        {props.connection.canImport && (
          <Button size="sm" variant="primary" loading={busy === 'save'} disabled={!email.text.trim() || props.connection.status !== 'active'} onClick={() => void send(true)}>
            {t('sites.saveLead')}
          </Button>
        )}
      </div>
      {result && (
        <section aria-label={t('sites.parsed')} className="leads-stack">
          {result.preview ? (
            <>
              <h3>{t('sites.parsed')}</h3>
              <FactList
                facts={[
                  { id: 'enquiryId', label: t('sites.field.enquiryId'), value: result.preview.enquiryId, ltr: true },
                  ...Object.entries(result.preview.fields).map(([field, value]) => ({ id: field, label: t(`sites.field.${field}` as MessageKey), value, ltr: ['email', 'phone', 'whatsapp'].includes(field) })),
                  { id: 'basis', label: t('sites.basisLabel'), value: result.preview.consent ? t('sites.consentStatedWith', { purposes: result.preview.consent.purposes.map((purpose) => t(`adleads.purpose.${purpose}` as MessageKey)).join(', ') }) : t(`sites.basis.${codeKey(result.preview.basis)}` as MessageKey) },
                ]}
              />
              {result.outcome && <p role="status">{codeText(result.outcome)}</p>}
            </>
          ) : (
            <p className="field-error" role="alert">
              {t('sites.notParsed')}
            </p>
          )}
        </section>
      )}
    </Card>
  );
}

/** CSV from the site's export: the saved column mapping, a preview, then the import counts. */
function CsvCard(props: { connection: SiteConnectionDetail; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const codeText = useSiteCodeText();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<{ fileName: string; data: string } | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [result, setResult] = useState<(SiteCounts & { rows: number; problems: { row: number; code: string }[] }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  function close() {
    setOpen(false);
    setFile(null);
    setPreview(null);
    setResult(null);
    setProblem(null);
  }

  async function pick(chosen: File | undefined) {
    if (!chosen) return;
    setBusy(true);
    setProblem(null);
    const body = { fileName: chosen.name, data: await fileToBase64(chosen) };
    const answer = await api<CsvPreview>(`/v1/site-leads/connections/${props.connection.id}/csv/preview`, { method: 'POST', body });
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.problem.message);
      return;
    }
    setFile(body);
    setPreview(answer.data);
    setMapping(answer.data.suggested);
  }

  async function run() {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    const answer = await api<SiteCounts & { rows: number; problems: { row: number; code: string }[] }>(`/v1/site-leads/connections/${props.connection.id}/csv`, { method: 'POST', body: { ...file, mapping: Object.fromEntries(Object.entries(mapping).filter(([, value]) => value)) } });
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.problem.message);
      return;
    }
    setResult(answer.data);
    toast.show({ tone: answer.data.errors ? 'error' : 'success', message: t('adleads.counts', { created: answer.data.created, updated: answer.data.updated, repeat: answer.data.repeat, errors: answer.data.errors }) });
    props.onDone();
  }

  const saved = Object.entries(props.connection.csvMapping);
  return (
    <Card title={t('sites.csvTitle')}>
      <p className="muted">{t('sites.csvHelp')}</p>
      {saved.length > 0 ? (
        <p className="muted">{t('sites.csvSaved', { columns: saved.map(([field, heading]) => `${t(`sites.field.${field}` as MessageKey)} ← ${heading}`).join(', ') })}</p>
      ) : (
        <p className="muted">{t('sites.csvNoMapping')}</p>
      )}
      <Button size="sm" icon="upload" disabled={props.connection.status !== 'active'} onClick={() => setOpen(true)}>
        {t('sites.csvUpload')}
      </Button>
      <Modal
        open={open}
        onClose={close}
        title={t('sites.csvTitle')}
        footer={
          result ? (
            <Button variant="primary" onClick={close}>
              {t('leads.csv.done')}
            </Button>
          ) : (
            <>
              <Button onClick={close}>{t('sites.cancel')}</Button>
              <Button variant="primary" loading={busy} disabled={!preview || (!mapping.email && !mapping.phone && !mapping.whatsapp)} onClick={() => void run()}>
                {t('leads.csv.import', { rows: preview?.rows ?? 0 })}
              </Button>
            </>
          )
        }
      >
        <div className="leads-stack">
          {result ? (
            <>
              <p role="status">{t('adleads.counts', { created: result.created, updated: result.updated, repeat: result.repeat, errors: result.errors })}</p>
              {result.problems.length > 0 && (
                <ul className="leads-problems">
                  {result.problems.map((item) => (
                    <li key={item.row}>{t('sites.csvProblem', { row: item.row, problem: codeText(item.code) })}</li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <label className="leads-file">
                <span>{t('leads.csv.choose')}</span>
                <input type="file" accept=".csv,text/csv" disabled={busy} aria-label={t('leads.csv.choose')} onChange={(event) => void pick(event.target.files?.[0])} />
              </label>
              {preview && (
                <>
                  <p>{t('leads.csv.found', { rows: preview.rows, max: preview.maxRows })}</p>
                  <div className="leads-mapping">
                    {preview.fields.map((field) => (
                      <SelectField
                        key={field}
                        label={t(`sites.field.${field}` as MessageKey)}
                        value={mapping[field] ?? ''}
                        options={[{ value: '', label: t('leads.csv.notInFile') }, ...preview.headings.map((heading) => ({ value: heading, label: heading }))]}
                        onChange={(event) => setMapping((current) => ({ ...current, [field]: event.target.value }))}
                      />
                    ))}
                  </div>
                </>
              )}
            </>
          )}
          {problem && (
            <p className="field-error" role="alert">
              {problem}
            </p>
          )}
        </div>
      </Modal>
    </Card>
  );
}
