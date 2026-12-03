'use client';

import { Button, Card, SelectField, SideSheet, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import type { Asset } from '@/lib/content';
import { type CategorySuggestion, type HeaderMedia, META_STATUS_TONES, type WhatsAppAtMeta, WHATSAPP_CATEGORIES, type WhatsAppCategory, variableKey } from '@/lib/templates';

/**
 * M07-02: Meta's category of a WhatsApp template (marketing, utility, authentication), with the
 * Content agent's suggestion as an AI chip. Accept only fills the field (Save keeps it). Locked once
 * a version was approved (WD-35).
 */
export function WhatsAppCategoryField(props: { templateId: string | null; value: WhatsAppCategory; locked: boolean; editable: boolean; canSuggest: boolean; onChange: (value: WhatsAppCategory) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [suggestion, setSuggestion] = useState<CategorySuggestion | null>(null);
  const [state, setState] = useState<'open' | 'accepted'>('open');
  const [busy, setBusy] = useState(false);

  async function suggest() {
    setBusy(true);
    const answer = await api<CategorySuggestion>(`/v1/templates/${props.templateId}/whatsapp/category-suggestion`, { method: 'POST', body: {} });
    setBusy(false);
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message || t('whatsapp.error') });
      return;
    }
    setState('open');
    setSuggestion(answer.data);
  }

  return (
    <div className="content-form">
      <SelectField
        label={t('whatsapp.category.label')}
        help={props.locked && props.editable ? t('templates.categoryLocked') : t('whatsapp.category.help')}
        value={props.value}
        disabled={!props.editable || props.locked}
        options={WHATSAPP_CATEGORIES.map((value) => ({ value, label: t(`whatsapp.category.${value}` as MessageKey) }))}
        onChange={(event) => props.onChange(event.target.value as WhatsAppCategory)}
      />
      {props.templateId && props.canSuggest && props.editable && !props.locked && !suggestion && (
        <div className="tpl-draft-actions">
          <Button size="sm" variant="tertiary" icon="ai" loading={busy} onClick={() => void suggest()}>
            {t('whatsapp.category.suggest')}
          </Button>
        </div>
      )}
      {suggestion && (
        <AiChip
          title={t('whatsapp.category.chip', { category: t(`whatsapp.category.${suggestion.category}` as MessageKey) })}
          confidence={suggestion.confidence}
          reasons={suggestion.reasons.map((reason) => t(`whatsapp.category.reason.${reason.replace(/_/g, '-')}` as MessageKey))}
          labels={{
            level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') },
            why: t('copilot.chip.why'),
            accept: t('copilot.chip.accept'),
            dismiss: t('copilot.chip.dismiss'),
            accepted: t('copilot.chip.accepted'),
          }}
          state={state}
          onAccept={() => {
            props.onChange(suggestion.category);
            setState('accepted');
          }}
          onDismiss={() => setSuggestion(null)}
        >
          <p className="content-muted">{t('whatsapp.category.chipText', { agent: suggestion.agentName })}</p>
        </AiChip>
      )}
    </div>
  );
}

/** M07-02: an image, video or document header from the brand's (or the company's) asset library. */
export function HeaderMediaField(props: { brandId: string; value: HeaderMedia | undefined; editable: boolean; onChange: (value: HeaderMedia | undefined) => void }) {
  const { t } = useI18n();
  const type = props.value?.type ?? '';
  const [assets, setAssets] = useState<Asset[]>([]);
  useEffect(() => {
    if (!type) return;
    void api<{ items: Asset[] }>(`/v1/assets?type=${type}`).then((answer) => setAssets(answer.ok ? answer.data.items.filter((asset) => asset.brandId === null || asset.brandId === props.brandId) : []));
  }, [type, props.brandId]);
  return (
    <div className="tpl-button-row">
      <SelectField
        label={t('whatsapp.media.type')}
        help={t('whatsapp.media.help')}
        value={type}
        disabled={!props.editable}
        options={[
          { value: '', label: t('whatsapp.media.none') },
          { value: 'image', label: t('whatsapp.media.image') },
          { value: 'video', label: t('whatsapp.media.video') },
          { value: 'document', label: t('whatsapp.media.document') },
        ]}
        onChange={(event) => props.onChange(event.target.value ? { type: event.target.value as HeaderMedia['type'], assetId: '' } : undefined)}
      />
      {props.value && (
        <SelectField
          label={t('whatsapp.media.asset')}
          value={props.value.assetId}
          disabled={!props.editable}
          options={[{ value: '', label: t('whatsapp.media.pick') }, ...assets.map((asset) => ({ value: asset.id, label: asset.name }))]}
          onChange={(event) => props.onChange({ ...props.value!, assetId: event.target.value })}
        />
      )}
    </div>
  );
}

/**
 * M07-02: the template at Meta — the number (account) it goes to, each submission per language with
 * Meta's status (approved, or rejected with the reason), Submit (the newest approved version, with a
 * sample value for every variable), "Sync now", and on this computer a simulated review.
 */
export function WhatsAppMetaCard(props: { templateId: string; timeZone: string; dirty: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<WhatsAppAtMeta | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function load() {
    const answer = await api<WhatsAppAtMeta>(`/v1/templates/${props.templateId}/whatsapp`);
    if (answer.ok && Array.isArray(answer.data?.submissions)) setData(answer.data);
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.templateId]);

  async function sync() {
    setBusy('sync');
    const answer = await api<{ changed: number; reason: string | null; whatsapp: WhatsAppAtMeta }>(`/v1/templates/${props.templateId}/whatsapp/sync`, { method: 'POST', body: {} });
    setBusy(null);
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message || t('whatsapp.error') });
      return;
    }
    setData(answer.data.whatsapp);
    toast.show({ tone: answer.data.reason ? 'warning' : 'success', message: answer.data.reason ? t('whatsapp.meta.syncFailed') : t('whatsapp.meta.synced', { n: answer.data.changed }) });
  }

  async function simulate(submissionId: string, decision: 'approved' | 'rejected') {
    setBusy(`${decision}:${submissionId}`);
    const answer = await api<WhatsAppAtMeta>(`/v1/messaging/whatsapp/templates/${submissionId}/simulate`, { method: 'POST', body: { decision } });
    setBusy(null);
    if (answer.ok) setData(answer.data);
    else toast.show({ tone: 'error', message: answer.problem.message || t('whatsapp.error') });
  }

  if (!data) return null;
  return (
    <Card title={t('whatsapp.meta.title')} icon="comment">
      {data.number ? (
        <p className="content-muted">
          {t('whatsapp.meta.goesTo')}{' '}
          <bdi>{data.number.displayName}</bdi> · <span dir="ltr" className="num">{data.number.displayPhone}</span>
          {data.number.mode === 'mock' ? ` · ${t('whatsapp.mock')}` : ''}
        </p>
      ) : (
        <p className="content-muted">
          {t('whatsapp.meta.noNumber')} <Link href="/settings/channels?tab=whatsapp">{t('whatsapp.meta.connectLink')}</Link>
        </p>
      )}
      {data.approvedVersion === null && <p className="content-muted">{t('whatsapp.meta.approveFirst')}</p>}
      {data.needsOptOutButton && (
        <p className="tpl-error" role="alert">
          {t('whatsapp.meta.optOutRequired')}
        </p>
      )}
      {data.submissions.length === 0 ? (
        <p className="content-muted">{t('whatsapp.meta.none')}</p>
      ) : (
        <ul className="tpl-usages wa-submissions">
          {data.submissions.map((submission) => (
            <li key={submission.id}>
              <span>
                <span dir="ltr">{submission.metaName}</span> · {t(`content.lang.${submission.language}` as MessageKey)} · {t('templates.versionN', { version: submission.version })}
              </span>
              <StatusChip tone={META_STATUS_TONES[submission.status]}>{t(`whatsapp.meta.status.${submission.status}` as MessageKey)}</StatusChip>
              {submission.reason && (
                <span className="content-muted">
                  {t('whatsapp.meta.reason')} <bdi>{submission.reason}</bdi>
                </span>
              )}
              <span className="content-muted">
                {t('whatsapp.meta.submittedAt', { name: submission.submittedBy ?? t('whatsapp.system'), when: formatDateTime(t, submission.submittedAt, props.timeZone) })}
                {submission.lastSyncedAt ? ` · ${t('whatsapp.meta.lastSynced', { when: formatDateTime(t, submission.lastSyncedAt, props.timeZone) })}` : ''}
              </span>
              {data.can.simulate && submission.mode === 'mock' && submission.status === 'pending' && (
                <span className="tpl-draft-actions">
                  <Button size="sm" variant="tertiary" loading={busy === `approved:${submission.id}`} onClick={() => void simulate(submission.id, 'approved')}>
                    {t('whatsapp.meta.simulateApprove')}
                  </Button>
                  <Button size="sm" variant="tertiary" loading={busy === `rejected:${submission.id}`} onClick={() => void simulate(submission.id, 'rejected')}>
                    {t('whatsapp.meta.simulateReject')}
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="tpl-draft-actions">
        {data.can.submit && (
          <Button size="sm" icon="submit" disabled={props.dirty} onClick={() => setSubmitting(true)}>
            {t('whatsapp.meta.submit')}
          </Button>
        )}
        {data.can.sync && (
          <Button size="sm" variant="tertiary" icon="refresh" loading={busy === 'sync'} onClick={() => void sync()}>
            {t('whatsapp.meta.sync')}
          </Button>
        )}
      </div>
      {submitting && (
        <SubmitSheet
          templateId={props.templateId}
          data={data}
          onClose={() => setSubmitting(false)}
          onDone={(next) => {
            setSubmitting(false);
            setData(next);
            toast.show({ tone: 'success', message: t('whatsapp.meta.submitted') });
          }}
        />
      )}
    </Card>
  );
}

function SubmitSheet(props: { templateId: string; data: WhatsAppAtMeta; onClose: () => void; onDone: (next: WhatsAppAtMeta) => void }) {
  const { t } = useI18n();
  const [metaName, setMetaName] = useState(props.data.suggestedName);
  const [samples, setSamples] = useState<Record<string, string>>(() => Object.fromEntries(props.data.samples.map((sample) => [sample.variable, sample.value])));
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setProblem(null);
    const answer = await api<WhatsAppAtMeta>(`/v1/templates/${props.templateId}/whatsapp/submit`, { method: 'POST', body: { metaName: metaName.trim(), samples } });
    setBusy(false);
    if (!answer.ok) {
      setErrors(fieldErrors(answer.problem));
      setProblem(answer.problem.fields.length ? null : answer.problem.message || t('whatsapp.error'));
      return;
    }
    props.onDone(answer.data);
  }

  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={t('whatsapp.meta.submitTitle')}
      description={t('whatsapp.meta.submitText', { version: props.data.approvedVersion ?? 0, category: t(`whatsapp.category.${props.data.category}` as MessageKey) })}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('whatsapp.cancel')}</Button>
          <Button variant="primary" icon="submit" loading={busy} onClick={() => void submit()}>
            {t('whatsapp.meta.submit')}
          </Button>
        </>
      )}
    >
      <div className="content-form">
        {problem && (
          <p className="tpl-error" role="alert">
            {problem}
          </p>
        )}
        <TextField label={t('whatsapp.meta.name')} help={t('whatsapp.meta.nameHelp')} dir="ltr" maxLength={512} value={metaName} error={errors.metaName} onChange={(event) => setMetaName(event.target.value)} />
        {props.data.samples.length > 0 && <p className="content-muted">{t('whatsapp.meta.samplesHelp')}</p>}
        {props.data.samples.map((sample) => (
          <TextField
            key={sample.variable}
            label={t('whatsapp.meta.sample', { name: t(variableKey(sample.variable)) })}
            maxLength={200}
            value={samples[sample.variable] ?? ''}
            error={errors[`samples.${sample.variable}`]}
            onChange={(event) => setSamples({ ...samples, [sample.variable]: event.target.value })}
          />
        ))}
      </div>
    </SideSheet>
  );
}
