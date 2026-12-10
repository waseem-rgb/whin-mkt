'use client';

import {
  Breadcrumbs,
  Button,
  Card,
  DataGrid,
  EmptyState,
  type GridColumn,
  PageHeader,
  SegmentedControl,
  SelectField,
  StatusChip,
  Stepper,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type CustomField, fieldLabel, type NoticeVersion, PURPOSES, type Purpose, purposeKey } from '@/lib/contacts';
import { IMPORT_FIELD_TARGETS, type ImportBasis, type ImportPreview, type ImportSummary, part, type PreviewRow, type RowError, type UploadedImport } from '@/lib/privacy';

type Props = {
  history: ImportSummary[];
  brands: { id: string; name: string }[];
  fields: CustomField[];
  notices: NoticeVersion[];
  timeZone: string;
};

const MAX_BYTES = 10 * 1024 * 1024;

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Contacts → Import (M01-02): Upload → Map → Consent → Review, then the result. */
export function ImportWizard(props: Props) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [draft, setDraft] = useState<UploadedImport | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [brandId, setBrandId] = useState(props.brands[0]?.id ?? '');
  const [origin, setOrigin] = useState<'own' | 'bought'>('own');
  const [basis, setBasis] = useState<Record<Purpose, ImportBasis>>({ email: 'none', whatsapp: 'none', sms: 'none', calls: 'none', profiling: 'none' });
  const [proof, setProof] = useState({ source: '', collectedOn: '', noticeVersionId: '', reference: '' });
  const [duplicatePolicy, setDuplicatePolicy] = useState<'skip' | 'update'>('skip');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [done, setDone] = useState<ImportSummary | null>(null);

  const steps = [
    { id: 'upload', label: t('imports.step.upload') },
    { id: 'map', label: t('imports.step.map') },
    { id: 'consent', label: t('imports.step.consent') },
    { id: 'review', label: t('imports.step.review') },
  ];
  const declares = origin === 'own' && PURPOSES.some((purpose) => basis[purpose] !== 'none');
  const settings = () => ({
    mapping,
    brandId: brandId || null,
    duplicatePolicy,
    consent: {
      origin,
      purposes: origin === 'bought' ? {} : basis,
      proof: declares ? { source: proof.source, collectedOn: proof.collectedOn, noticeVersionId: proof.noticeVersionId || null, reference: proof.reference || null } : null,
    },
  });

  async function upload(file: File | undefined) {
    setProblem('');
    if (!file) return;
    if (file.size > MAX_BYTES) {
      setProblem(t('imports.upload.tooLarge'));
      return;
    }
    setBusy(true);
    const result = await api<UploadedImport>('/v1/contacts/imports', { method: 'POST', body: { fileName: file.name, content: await readBase64(file) } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem.message || t('imports.failed'));
      return;
    }
    setDraft(result.data);
    setMapping(result.data.suggested);
    setStep(1);
  }

  async function check() {
    if (!draft) return;
    setBusy(true);
    setProblem('');
    const result = await api<ImportPreview>(`/v1/contacts/imports/${draft.id}/preview`, { method: 'POST', body: settings() });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem.message || t('imports.failed'));
      return;
    }
    setPreview(result.data);
    setStep(3);
  }

  async function commit() {
    if (!draft) return;
    setBusy(true);
    const result = await api<ImportSummary>(`/v1/contacts/imports/${draft.id}/commit`, { method: 'POST', body: settings() });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('imports.failed') });
      return;
    }
    setDone(result.data);
    router.refresh();
  }

  async function startAgain() {
    if (draft && !done) await api(`/v1/contacts/imports/${draft.id}/discard`, { method: 'POST' });
    setDraft(null);
    setPreview(null);
    setDone(null);
    setProblem('');
    setStep(0);
  }

  const targetOptions = [
    { value: 'ignore', label: t('imports.target.ignore') },
    ...IMPORT_FIELD_TARGETS.map((target) => ({ value: target, label: t(`imports.target.${target}` as MessageKey) })),
    ...PURPOSES.map((purpose) => ({ value: `consent.${purpose}`, label: t('imports.target.consent', { purpose: t(purposeKey(purpose)) }) })),
    ...props.fields.filter((field) => field.status === 'active').map((field) => ({ value: `custom.${field.key}`, label: fieldLabel(field, locale) })),
  ];
  const mapped = new Set(Object.values(mapping));
  const counts = preview?.counts;
  const countChips = (values: Partial<NonNullable<typeof counts>>) => (
    <ul className="import-counts">
      {(['create', 'update', 'skip', 'erased', 'marketable', 'notMarketable', 'consentRecords'] as const).map((key) =>
        values[key] ? (
          <li key={key}>
            <strong>{values[key]}</strong> <span className="muted">{t(`imports.count.${key}` as MessageKey)}</span>
          </li>
        ) : null,
      )}
    </ul>
  );

  const errorColumns: GridColumn<RowError>[] = [
    { id: 'row', header: t('imports.col.row'), value: (row) => row.row, align: 'end', mobile: 'title' },
    { id: 'column', header: t('imports.col.column'), value: (row) => row.column ?? '—', mobile: 'subtitle' },
    { id: 'message', header: t('imports.col.problem'), value: (row) => row.message, mobile: true },
  ];
  const previewColumns: GridColumn<PreviewRow>[] = [
    { id: 'row', header: t('imports.col.row'), value: (row) => row.row, align: 'end' },
    { id: 'name', header: t('imports.col.name'), value: (row) => row.displayName ?? t('imports.erasedPerson'), mobile: 'title' },
    { id: 'email', header: t('imports.target.email'), value: (row) => row.email ?? '', render: (row) => <bdi dir="ltr">{row.email}</bdi> },
    { id: 'phone', header: t('imports.target.phone'), value: (row) => row.phone ?? row.whatsapp ?? '', render: (row) => <bdi dir="ltr">{row.phone ?? row.whatsapp}</bdi>, mobile: 'subtitle' },
    { id: 'city', header: t('imports.target.city'), value: (row) => row.city ?? '' },
    { id: 'action', header: t('imports.col.action'), value: (row) => t(`imports.action.${row.action}` as MessageKey), render: (row) => <StatusChip tone={row.action === 'create' ? 'success' : row.action === 'update' ? 'info' : 'neutral'}>{t(`imports.action.${row.action}` as MessageKey)}</StatusChip>, mobile: true },
    {
      id: 'consent',
      header: t('imports.col.consent'),
      value: (row) => row.consents.map((consent) => t(purposeKey(consent.purpose))).join(', '),
      render: (row) =>
        row.consents.some((consent) => consent.status === 'given') ? (
          row.consents.map((consent) => (
            <StatusChip key={consent.purpose} tone={consent.status === 'given' ? 'success' : 'neutral'}>
              {t(purposeKey(consent.purpose))}
            </StatusChip>
          ))
        ) : (
          <StatusChip tone="warning">{t('imports.notMarketable')}</StatusChip>
        ),
      mobile: true,
    },
  ];
  const historyColumns: GridColumn<ImportSummary>[] = [
    { id: 'file', header: t('imports.history.file'), value: (row) => row.fileName, render: (row) => <bdi>{row.fileName}</bdi>, mobile: 'title' },
    { id: 'by', header: t('imports.history.by'), value: (row) => row.createdBy, mobile: 'subtitle' },
    { id: 'when', header: t('imports.history.when'), value: (row) => formatDateTime(t, row.completedAt ?? row.createdAt, props.timeZone), mobile: true },
    { id: 'status', header: t('imports.history.status'), value: (row) => t(`imports.status.${row.status}` as MessageKey), render: (row) => <StatusChip tone={row.status === 'completed' ? 'success' : 'neutral'}>{t(`imports.status.${row.status}` as MessageKey)}</StatusChip>, mobile: true },
    { id: 'rows', header: t('imports.history.rows'), value: (row) => row.rowCount, align: 'end' },
    { id: 'created', header: t('imports.history.created'), value: (row) => row.counts.create ?? 0, align: 'end' },
    { id: 'consent', header: t('imports.history.consent'), value: (row) => row.counts.consentRecords ?? 0, align: 'end' },
  ];

  return (
    <>
      <Breadcrumbs linkAs={Link} items={[{ label: t('contacts.title'), href: '/audience' }, { label: t('imports.title') }]} />
      <PageHeader title={t('imports.title')} subtitle={t('imports.subtitle')} />
      <Card className="import-card">
        <Stepper label={t('imports.stepsLabel')} steps={steps} current={done ? 4 : step} />
        {problem && (
          <p className="import-problem" role="alert">
            {problem}
          </p>
        )}

        {done ? (
          <div className="import-step">
            <EmptyState icon="success" title={t('imports.done.title')} text={t('imports.done.text', { file: done.fileName })} />
            {countChips(done.counts)}
            <div className="import-actions">
              <Button onClick={startAgain}>{t('imports.another')}</Button>
              <Link className="btn btn-primary" href="/audience?source=import">
                {t('imports.done.open')}
              </Link>
            </div>
          </div>
        ) : step === 0 ? (
          <div className="import-step">
            <p>{t('imports.upload.intro')}</p>
            <label className="import-drop">
              <span className="import-drop-title">{busy ? t('imports.upload.reading') : t('imports.upload.choose')}</span>
              <span className="muted small">{t('imports.upload.limits')}</span>
              <input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(event) => upload(event.target.files?.[0])} />
            </label>
            <p className="muted small">{t('imports.upload.privacy')}</p>
          </div>
        ) : step === 1 && draft ? (
          <div className="import-step">
            <p>{t('imports.map.intro', { file: draft.fileName, rows: draft.rowCount })}</p>
            <div className="import-map">
              {draft.headings.map((heading, index) => (
                <div className="import-map-row" key={heading}>
                  <div>
                    <strong>
                      <bdi>{heading}</bdi>
                    </strong>
                    <span className="muted small">
                      <bdi>{draft.sampleRows.map((row) => row[index]).filter(Boolean).slice(0, 2).join(' · ') || '—'}</bdi>
                    </span>
                  </div>
                  <SelectField label={t('imports.map.field')} value={mapping[heading] ?? 'ignore'} options={targetOptions} onChange={(event) => setMapping({ ...mapping, [heading]: event.target.value })} />
                </div>
              ))}
            </div>
            {!['email', 'phone', 'whatsapp'].some((target) => mapped.has(target)) && <p role="alert">{t('imports.map.needIdentifier')}</p>}
            <SelectField label={t('imports.map.brand')} value={brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
            <div className="import-actions">
              <Button onClick={startAgain}>{t('imports.back')}</Button>
              <Button variant="primary" disabled={!['email', 'phone', 'whatsapp'].some((target) => mapped.has(target))}
                onClick={() => {
                  // A consent column in the file is the likely basis for its purpose (WF review: it defaulted to "No consent").
                  setBasis((current) => Object.fromEntries(PURPOSES.map((purpose) => [purpose, current[purpose] === 'none' && mapped.has(`consent.${purpose}`) ? 'column' : current[purpose]])) as Record<Purpose, ImportBasis>);
                  setStep(2);
                }}
              >
                {t('imports.next')}
              </Button>
            </div>
          </div>
        ) : step === 2 ? (
          <div className="import-step">
            <p>{t('imports.consent.intro')}</p>
            <SegmentedControl
              label={t('imports.consent.origin')}
              value={origin}
              onChange={setOrigin}
              options={[
                { value: 'own', label: t('imports.origin.own') },
                { value: 'bought', label: t('imports.origin.bought') },
              ]}
            />
            {origin === 'bought' ? (
              <p className="import-note" role="status">
                {t('imports.consent.boughtNote')}
              </p>
            ) : (
              <div className="import-purposes">
                {PURPOSES.map((purpose) => (
                  <SelectField
                    key={purpose}
                    label={t(purposeKey(purpose))}
                    value={basis[purpose]}
                    onChange={(event) => setBasis({ ...basis, [purpose]: event.target.value as ImportBasis })}
                    options={[
                      { value: 'none', label: t('imports.basis.none') },
                      { value: 'file', label: t('imports.basis.file') },
                      { value: 'column', label: t('imports.basis.column'), disabled: !mapped.has(`consent.${purpose}`) },
                    ]}
                  />
                ))}
              </div>
            )}
            {!declares && <p className="import-note">{t('imports.consent.noneNote')}</p>}
            {declares && (
              <fieldset className="import-proof">
                <legend>{t('imports.proof.title')}</legend>
                <TextField label={t('imports.proof.source')} help={t('imports.proof.sourceHelp')} required value={proof.source} maxLength={500} onChange={(event) => setProof({ ...proof, source: event.target.value })} />
                <TextField label={t('imports.proof.collectedOn')} required type="date" value={proof.collectedOn} onChange={(event) => setProof({ ...proof, collectedOn: event.target.value })} />
                <SelectField
                  label={t('imports.proof.notice')}
                  value={proof.noticeVersionId}
                  placeholder={t('imports.proof.noticeNone')}
                  options={props.notices.filter((notice) => notice.status === 'published').map((notice) => ({ value: notice.id, label: `${notice.title} · v${notice.version} · ${notice.language.toUpperCase()}` }))}
                  onChange={(event) => setProof({ ...proof, noticeVersionId: event.target.value })}
                />
                <TextField label={t('imports.proof.reference')} help={t('imports.proof.referenceHelp')} value={proof.reference} maxLength={200} onChange={(event) => setProof({ ...proof, reference: event.target.value })} />
              </fieldset>
            )}
            <SegmentedControl
              label={t('imports.dup.label')}
              value={duplicatePolicy}
              onChange={setDuplicatePolicy}
              options={[
                { value: 'skip', label: t('imports.dup.skip') },
                { value: 'update', label: t('imports.dup.update') },
              ]}
            />
            <p className="muted small">{t('imports.dup.note')}</p>
            <div className="import-actions">
              <Button onClick={() => setStep(1)}>{t('imports.back')}</Button>
              <Button variant="primary" disabled={busy || (declares && (!proof.source.trim() || !proof.collectedOn))} onClick={check}>
                {t('imports.check')}
              </Button>
            </div>
          </div>
        ) : step === 3 && preview && draft ? (
          <div className="import-step">
            {countChips(preview.counts)}
            {preview.errorCount > 0 ? (
              <>
                <div className="import-problem" role="alert">
                  <strong>{t('imports.review.errorsTitle', { count: preview.errorCount })}</strong>
                  <p>{t('imports.review.errorsText')}</p>
                </div>
                <DataGrid label={t('imports.review.errorsTitle', { count: preview.errorCount })} columns={errorColumns} rows={preview.errors} rowKey={(row) => `${row.row}-${row.column}-${row.code}`} csvFileName={`${draft.fileName.replace(/\.\w+$/, '')}-problems.csv`} />
                <div className="import-actions">
                  <Button onClick={() => setStep(1)}>{t('imports.review.changeMapping')}</Button>
                  <Button variant="primary" onClick={startAgain}>
                    {t('imports.review.retry')}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <h2 className="import-subtitle">{t('imports.review.previewTitle')}</h2>
                <DataGrid label={t('imports.review.previewTitle')} columns={previewColumns} rows={preview.preview} rowKey={(row) => String(row.row)} />
                {preview.counts.notMarketable > 0 && <p className="import-note">{t('imports.review.notMarketableNote', { count: preview.counts.notMarketable })}</p>}
                <div className="import-actions">
                  <Button onClick={() => setStep(2)}>{t('imports.back')}</Button>
                  <Button variant="primary" disabled={busy || preview.counts.create + preview.counts.update === 0} onClick={commit}>
                    {t('imports.review.import', { count: preview.counts.create + preview.counts.update })}
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : null}
      </Card>

      <h2 className="import-subtitle">{t('imports.history.title')}</h2>
      {props.history.length ? (
        <DataGrid label={t('imports.history.title')} columns={historyColumns} rows={props.history} rowKey={(row) => row.id} />
      ) : (
        <Card>
          <EmptyState icon="info" title={t('imports.history.emptyTitle')} text={t('imports.history.emptyText')} />
        </Card>
      )}
    </>
  );
}
