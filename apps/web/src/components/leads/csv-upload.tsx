'use client';

import { Button, CheckboxField, Modal, SelectField } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type CsvPreview, type CsvResult, fileToBase64, keyPart } from '@/lib/leads';

/**
 * M08-09: upload leads from a CSV file (an expo list, a walk-in register). Pick the brand and the
 * file, check which column is which, then import: duplicates are folded into the open lead, the
 * consent basis column is read, and consent is recorded only when the person confirms the proof.
 * Uploaded leads get no automatic reply unless asked (WD-69).
 */
export function CsvUpload(props: { open: boolean; brands: { id: string; name: string }[]; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [brandId, setBrandId] = useState(props.brands[0]?.id ?? '');
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [confirmProof, setConfirmProof] = useState(false);
  const [autoReply, setAutoReply] = useState(false);
  const [result, setResult] = useState<CsvResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function reset() {
    setFile(null);
    setPreview(null);
    setMapping({});
    setConfirmProof(false);
    setAutoReply(false);
    setResult(null);
    setProblem(null);
  }

  async function pick(chosen: File | undefined) {
    if (!chosen) return;
    setBusy(true);
    setProblem(null);
    const data = await fileToBase64(chosen);
    setFile({ name: chosen.name, data });
    const answer = await api<CsvPreview>('/v1/leads/import/preview', { method: 'POST', body: { brandId, fileName: chosen.name, data } });
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.problem.message || t('leads.csv.failed'));
      return;
    }
    setPreview(answer.data);
    setMapping(answer.data.suggested);
  }

  async function run() {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    const answer = await api<CsvResult>('/v1/leads/import', { method: 'POST', body: { brandId, fileName: file.name, data: file.data, mapping: Object.fromEntries(Object.entries(mapping).filter(([, heading]) => heading)), confirmProof, autoReply } });
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.problem.message || t('leads.csv.failed'));
      return;
    }
    setResult(answer.data);
  }

  const close = () => {
    const done = result !== null;
    reset();
    if (done) props.onDone();
    else props.onClose();
  };

  return (
    <Modal
      open={props.open}
      onClose={close}
      title={t('leads.csv.title')}
      footer={
        result ? (
          <Button variant="primary" onClick={close}>
            {t('leads.csv.done')}
          </Button>
        ) : (
          <>
            <Button onClick={close}>{t('leads.cancel')}</Button>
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
            <p role="status">{t('leads.csv.result', { created: result.created, updated: result.updated, invalid: result.invalid, rows: result.rows })}</p>
            <p className="muted">{t('leads.csv.consentResult', { recorded: result.consentRecorded, notRecorded: result.consentNotRecorded })}</p>
            {result.notVisible > 0 && <p className="muted">{t('leads.csv.notVisible', { count: result.notVisible })}</p>}
            {result.problems.length > 0 && (
              <ul className="leads-problems">
                {result.problems.map((item) => (
                  <li key={item.row}>{t('leads.csv.problemRow', { row: item.row, codes: item.fields.map((code) => (code === 'contact_not_visible' ? t('leads.csv.contactNotVisible') : code)).join(', ') })}</li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <p className="muted">{t('leads.csv.help')}</p>
            <SelectField label={t('leads.filter.brand')} required value={brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
            <label className="leads-file">
              <span>{t('leads.csv.choose')}</span>
              <input type="file" accept=".csv,text/csv" disabled={busy || !brandId} aria-label={t('leads.csv.choose')} onChange={(event) => void pick(event.target.files?.[0])} />
            </label>
            {preview && (
              <>
                <p>{t('leads.csv.found', { rows: preview.rows, max: preview.maxRows })}</p>
                <div className="leads-mapping">
                  {preview.fields.map((field) => (
                    <SelectField
                      key={field}
                      label={t(`leads.field.${keyPart(field)}` as MessageKey)}
                      value={mapping[field] ?? ''}
                      options={[{ value: '', label: t('leads.csv.notInFile') }, ...preview.headings.map((heading) => ({ value: heading, label: heading }))]}
                      onChange={(event) => setMapping((current) => ({ ...current, [field]: event.target.value }))}
                    />
                  ))}
                </div>
                <CheckboxField label={t('leads.csv.confirmProof')} checked={confirmProof} onChange={(event) => setConfirmProof(event.target.checked)} />
                <CheckboxField label={t('leads.csv.autoReply')} checked={autoReply} onChange={(event) => setAutoReply(event.target.checked)} />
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
  );
}
