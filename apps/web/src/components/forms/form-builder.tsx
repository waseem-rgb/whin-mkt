'use client';

import { Button, Card, CheckboxField, ConfirmDialog, DataGrid, EmptyState, FactList, IconButton, PageHeader, SegmentedControl, SelectField, StatusChip, SupportBanner, TabPanel, Tabs, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api } from '@/lib/api-client';
import {
  CONSENT_PURPOSES,
  type ConsentPurpose,
  FIELD_MAPS,
  FIELD_TYPES,
  FORM_LANGUAGES,
  type FieldType,
  type FormDefinition,
  type FormDetail,
  type FormField,
  type FormLanguage,
  type FormOptions,
  type LocalText,
  type PublicForm,
  STATUS_TONE,
  type Submission,
  type SubmissionPage,
  keyFrom,
  textIn,
} from '@/lib/forms';
import { PublicFormView } from './public-form';

type Tab = 'build' | 'share' | 'answers';
const WITH_OPTIONS: FieldType[] = ['select', 'multi_select'];
const WITH_LENGTH: FieldType[] = ['text', 'textarea'];

/** What the public page would show for the draft, in one language (the live preview). */
function previewOf(draft: FormDefinition, detail: FormDetail, language: FormLanguage): PublicForm {
  const text = (value: LocalText | undefined) => textIn(value, language, draft.defaultLanguage);
  return {
    key: detail.publicKey,
    brand: detail.brand.name,
    language,
    languages: draft.languages,
    direction: language === 'ar' ? 'rtl' : 'ltr',
    closed: false,
    title: text(draft.title),
    intro: text(draft.intro),
    submitLabel: text(draft.submitLabel),
    fields: draft.fields
      .filter((field) => field.type !== 'hidden')
      .map((field) => ({
        key: field.key,
        type: field.type,
        label: text(field.label),
        help: text(field.help),
        required: field.required,
        options: (field.options ?? []).map((option) => ({ value: option.value, label: text(option.label) })),
        minLength: field.minLength ?? null,
        maxLength: field.maxLength ?? null,
        min: field.min ?? null,
        max: field.max ?? null,
        defaultCountry: field.defaultCountry ?? null,
      })),
    consents: draft.consents.map((purpose) => ({ purpose, text: detail.consentPreview[language]?.[purpose] ?? '' })),
    notice: detail.noticeLink[language] ?? { text: '', url: null },
    token: '',
    challenge: { kind: 'none', bits: 0 },
    captcha: 'none',
    minSeconds: 0,
  };
}

/**
 * The form builder (M08-01): fields with validation, texts per language (Arabic right to left),
 * consent boxes per purpose worded by the country pack, the thank-you, spam protection and the
 * campaign; a live preview; Save keeps a draft, Publish makes a new version (the public link always
 * shows the published one). Share gives the hosted link and the embed codes; Answers lists what came in.
 */
export function FormBuilder(props: { initial: FormDetail; options: FormOptions; canEdit: boolean; canExport: boolean; timeZone: string }) {
  const { t, locale } = useI18n();
  const tk = (key: string, values?: Record<string, string | number>) => t(key.replace(/_/g, "-") as MessageKey, values);
  const toast = useToast();
  const router = useRouter();
  const [detail, setDetail] = useState(props.initial);
  const [draft, setDraft] = useState<FormDefinition>(props.initial.draft);
  const [name, setName] = useState(props.initial.name);
  const [campaignId, setCampaignId] = useState(props.initial.campaign?.id ?? '');
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<Tab>('build');
  const [editLang, setEditLang] = useState<FormLanguage>(props.initial.draft.languages.includes(locale as FormLanguage) ? (locale as FormLanguage) : props.initial.draft.defaultLanguage);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [archiving, setArchiving] = useState(false);
  const readOnly = !props.canEdit || detail.status === 'archived';

  const change = (update: (current: FormDefinition) => FormDefinition) => {
    setDraft((current) => update(structuredClone(current)));
    setDirty(true);
  };
  const setText = (current: LocalText | undefined, value: string): LocalText => ({ ...(current ?? {}), [editLang]: value });
  const changeField = (index: number, update: (field: FormField) => void) =>
    change((current) => {
      update(current.fields[index]!);
      return current;
    });

  async function save(): Promise<boolean> {
    setBusy('save');
    setProblem(null);
    const result = await api<FormDetail>(`/v1/forms/${detail.id}`, { method: 'PUT', body: { name, definition: draft, campaignId: campaignId || null } });
    setBusy('');
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return false;
    }
    setDetail(result.data);
    setDraft(result.data.draft);
    setDirty(false);
    toast.show({ tone: 'success', message: t('forms.builder.saved') });
    return true;
  }

  async function publish() {
    if (dirty && !(await save())) return;
    setBusy('publish');
    setProblem(null);
    const result = await api<FormDetail>(`/v1/forms/${detail.id}/publish`, { method: 'POST' });
    setBusy('');
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setDetail(result.data);
    toast.show({ tone: 'success', message: t('forms.builder.published', { version: result.data.publishedVersion ?? 1 }) });
    router.refresh();
  }

  async function setStatus(status: 'live' | 'paused' | 'archived') {
    setBusy(status);
    const result = await api<FormDetail>(`/v1/forms/${detail.id}/status`, { method: 'POST', body: { status } });
    setBusy('');
    setArchiving(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setDetail(result.data);
    toast.show({ tone: 'success', message: tk(`forms.builder.statusChanged.${status}`) });
  }

  function addField(type: FieldType) {
    change((current) => {
      const label = tk(`forms.type.${type}`);
      current.fields.push({ key: keyFrom(type, current.fields.map((field) => field.key)), type, label: { [editLang]: label }, required: false, ...(WITH_OPTIONS.includes(type) ? { options: [] } : {}), ...(type === 'hidden' ? { value: '' } : {}) });
      return current;
    });
  }

  function move(index: number, by: number) {
    change((current) => {
      const [field] = current.fields.splice(index, 1);
      current.fields.splice(index + by, 0, field!);
      return current;
    });
  }

  // Problems from the API, named in words a person knows ("Field "Email" · Label (العربية)").
  const problems = (problem?.fields ?? []).map((item) => {
    const match = /^definition\.fields\.(\d+)\.?(.*)$/.exec(item.field);
    const where = match ? t('forms.builder.problemField', { field: textIn(draft.fields[Number(match[1])]?.label, editLang, draft.defaultLanguage) || String(Number(match[1]) + 1) }) : item.field.replace(/^definition\./, '');
    return `${where}: ${item.message}`;
  });

  const preview = useMemo(() => previewOf(draft, detail, editLang), [draft, detail, editLang]);
  const languageNames: Record<FormLanguage, string> = { en: t('forms.language.en'), ar: t('forms.language.ar'), hi: t('forms.language.hi') };
  const campaigns = props.options.campaigns.filter((campaign) => campaign.brandId === null || campaign.brandId === detail.brand.id);

  const actions = !readOnly && (
    <>
      {detail.status === 'live' && (
        <Button icon="clock" loading={busy === 'paused'} onClick={() => void setStatus('paused')}>
          {t('forms.builder.pause')}
        </Button>
      )}
      {detail.status === 'paused' && (
        <Button icon="refresh" loading={busy === 'live'} onClick={() => void setStatus('live')}>
          {t('forms.builder.resume')}
        </Button>
      )}
      <Button icon="save" loading={busy === 'save'} disabled={!dirty} onClick={() => void save()}>
        {t('forms.builder.saveDraft')}
      </Button>
      <Button variant="primary" icon="submit" loading={busy === 'publish'} disabled={!dirty && !detail.draftChanged && detail.publishedVersion !== null} onClick={() => void publish()}>
        {t('forms.builder.publish')}
      </Button>
    </>
  );

  return (
    <>
      <PageHeader
        title={name || detail.name}
        breadcrumbs={[{ label: t('forms.title'), href: '/forms' }, { label: detail.name }]}
        linkAs={Link}
        subtitle={
          <span className="forms-status">
            <StatusChip tone={STATUS_TONE[detail.status]}>{tk(`forms.status.${detail.status}`)}</StatusChip>
            <span>{detail.brand.name}</span>
            <span>{detail.publishedVersion ? t('forms.builder.versionLive', { version: detail.publishedVersion }) : t('forms.builder.notPublished')}</span>
            {(dirty || (detail.draftChanged && detail.publishedVersion !== null)) && <span>{t('forms.builder.draftChanges')}</span>}
          </span>
        }
        actions={actions}
      />
      <Tabs
        id="form"
        label={t('forms.builder.tabs')}
        items={[
          { id: 'build', label: t('forms.builder.tabBuild') },
          { id: 'share', label: t('forms.builder.tabShare') },
          { id: 'answers', label: t('forms.builder.tabAnswers'), count: detail.submissions },
        ]}
        selected={tab}
        onSelect={(id) => setTab(id as Tab)}
      />
      {problems.length > 0 && (
        <SupportBanner
          title={problem?.message ?? ''}
          text={
            <ul className="forms-problems">
              {problems.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          }
        />
      )}
      <TabPanel tabsId="form" id="build" selected={tab === 'build'}>
        <div className="form-builder">
          <div className="form-builder-editor">
            <Card title={t('forms.builder.basics')} titleAs="h2">
              <div className="forms-grid">
                <TextField label={t('forms.list.name')} required value={name} readOnly={readOnly} maxLength={120} onChange={(event) => (setName(event.target.value), setDirty(true))} />
                <SelectField
                  label={t('forms.builder.campaign')}
                  help={t('forms.builder.campaignHelp')}
                  value={campaignId}
                  disabled={readOnly}
                  options={[{ value: '', label: t('forms.builder.noCampaign') }, ...campaigns.map((campaign) => ({ value: campaign.id, label: campaign.name }))]}
                  onChange={(event) => (setCampaignId(event.target.value), setDirty(true))}
                />
              </div>
              <fieldset className="forms-inline">
                <legend>{t('forms.builder.languages')}</legend>
                {FORM_LANGUAGES.map((language) => (
                  <CheckboxField
                    key={language}
                    label={languageNames[language]}
                    checked={draft.languages.includes(language)}
                    disabled={readOnly || (draft.languages.length === 1 && draft.languages.includes(language))}
                    onChange={(event) =>
                      change((current) => {
                        current.languages = event.target.checked ? FORM_LANGUAGES.filter((item) => item === language || current.languages.includes(item)) : current.languages.filter((item) => item !== language);
                        if (!current.languages.includes(current.defaultLanguage)) current.defaultLanguage = current.languages[0]!;
                        if (!current.languages.includes(editLang)) setEditLang(current.languages[0]!);
                        return current;
                      })
                    }
                  />
                ))}
              </fieldset>
              <div className="forms-grid">
                <SelectField
                  label={t('forms.builder.defaultLanguage')}
                  value={draft.defaultLanguage}
                  disabled={readOnly}
                  options={draft.languages.map((language) => ({ value: language, label: languageNames[language] }))}
                  onChange={(event) => change((current) => ({ ...current, defaultLanguage: event.target.value as FormLanguage }))}
                />
              </div>
              <SegmentedControl label={t('forms.builder.editingIn')} value={editLang} options={draft.languages.map((language) => ({ value: language, label: languageNames[language] }))} onChange={setEditLang} />
              <p className="muted">{t('forms.builder.editingHelp', { language: languageNames[editLang] })}</p>
            </Card>

            <Card title={t('forms.builder.texts')} titleAs="h2">
              <div className="forms-stack" dir={editLang === 'ar' ? 'rtl' : 'ltr'} lang={editLang}>
                <TextField label={t('forms.builder.formTitle')} required value={draft.title[editLang] ?? ''} readOnly={readOnly} onChange={(event) => change((current) => ({ ...current, title: setText(current.title, event.target.value) }))} />
                <TextAreaField label={t('forms.builder.intro')} value={draft.intro[editLang] ?? ''} readOnly={readOnly} rows={2} onChange={(event) => change((current) => ({ ...current, intro: setText(current.intro, event.target.value) }))} />
                <TextField label={t('forms.builder.submitLabel')} required value={draft.submitLabel[editLang] ?? ''} readOnly={readOnly} onChange={(event) => change((current) => ({ ...current, submitLabel: setText(current.submitLabel, event.target.value) }))} />
              </div>
            </Card>

            <Card title={t('forms.builder.fields')} titleAs="h2">
              <ol className="form-fields">
                {draft.fields.map((field, index) => (
                  <li key={`${field.key}-${index}`} className="form-field-row">
                    <div className="form-field-head">
                      <strong>{textIn(field.label, editLang, draft.defaultLanguage) || field.key}</strong>
                      <span className="muted">
                        {tk(`forms.type.${field.type}`)} · <bdi dir="ltr">{field.key}</bdi>
                      </span>
                      {!readOnly && (
                        <span className="form-field-tools">
                          <IconButton icon="up" label={t('forms.builder.moveUp')} disabled={index === 0} onClick={() => move(index, -1)} />
                          <IconButton icon="down" label={t('forms.builder.moveDown')} disabled={index === draft.fields.length - 1} onClick={() => move(index, 1)} />
                          <IconButton icon="delete" label={t('forms.builder.removeField')} onClick={() => change((current) => ({ ...current, fields: current.fields.filter((_, at) => at !== index) }))} />
                        </span>
                      )}
                    </div>
                    <FieldEditor field={field} index={index} editLang={editLang} readOnly={readOnly} onChange={(update) => changeField(index, update)} taken={draft.fields.filter((_, at) => at !== index).map((item) => item.key)} />
                  </li>
                ))}
              </ol>
              {!readOnly && (
                <div className="forms-inline">
                  {FIELD_TYPES.map((type) => (
                    <Button key={type} size="sm" icon="add" onClick={() => addField(type)}>
                      {tk(`forms.type.${type}`)}
                    </Button>
                  ))}
                </div>
              )}
              <p className="muted">{t('forms.builder.utmNote')}</p>
            </Card>

            <Card title={t('forms.builder.consent')} titleAs="h2">
              <p className="muted">{t('forms.builder.consentHelp', { country: props.options.country })}</p>
              <div className="forms-stack">
                {CONSENT_PURPOSES.map((purpose) => (
                  <div key={purpose} className="form-consent-row">
                    <CheckboxField
                      label={tk(`forms.purpose.${purpose}`)}
                      checked={draft.consents.includes(purpose)}
                      disabled={readOnly}
                      onChange={(event) => change((current) => ({ ...current, consents: event.target.checked ? CONSENT_PURPOSES.filter((item) => item === purpose || current.consents.includes(item)) : current.consents.filter((item: ConsentPurpose) => item !== purpose) }))}
                    />
                    {draft.consents.includes(purpose) && (
                      <p className="form-consent-text" dir={editLang === 'ar' ? 'rtl' : 'ltr'} lang={editLang}>
                        {detail.consentPreview[editLang]?.[purpose]}
                      </p>
                    )}
                  </div>
                ))}
                <p className="muted">
                  {t('forms.builder.noticeLink')}{' '}
                  {detail.noticeLink[editLang]?.url ? (
                    <a href={detail.noticeLink[editLang]!.url!} target="_blank" rel="noopener">
                      {detail.noticeLink[editLang]!.text}
                    </a>
                  ) : (
                    <Link href="/settings/privacy-notices">{t('forms.builder.noNotice')}</Link>
                  )}
                </p>
                <CheckboxField label={t('forms.builder.doubleOptIn')} checked={draft.doubleOptIn} disabled={readOnly} onChange={(event) => change((current) => ({ ...current, doubleOptIn: event.target.checked }))} />
                <p className="muted">{t('forms.builder.doubleOptInHelp')}</p>
              </div>
            </Card>

            <Card title={t('forms.builder.afterSending')} titleAs="h2">
              <div className="forms-stack">
                <SegmentedControl
                  label={t('forms.builder.afterSending')}
                  value={draft.thankYou.kind}
                  options={[
                    { value: 'message', label: t('forms.builder.thankYouMessage') },
                    { value: 'redirect', label: t('forms.builder.thankYouRedirect') },
                  ]}
                  onChange={(kind) => !readOnly && change((current) => ({ ...current, thankYou: kind === 'message' ? { kind: 'message', message: {} } : { kind: 'redirect', url: 'https://' } }))}
                />
                {draft.thankYou.kind === 'message' ? (
                  <TextAreaField
                    label={t('forms.builder.thankYouText')}
                    dir={editLang === 'ar' ? 'rtl' : 'ltr'}
                    rows={2}
                    readOnly={readOnly}
                    value={draft.thankYou.message[editLang] ?? ''}
                    onChange={(event) => change((current) => ({ ...current, thankYou: { kind: 'message', message: setText(current.thankYou.kind === 'message' ? current.thankYou.message : {}, event.target.value) } }))}
                  />
                ) : (
                  <TextField label={t('forms.builder.redirectUrl')} help={t('forms.builder.redirectHelp')} dir="ltr" type="url" readOnly={readOnly} value={draft.thankYou.url} onChange={(event) => change((current) => ({ ...current, thankYou: { kind: 'redirect', url: event.target.value } }))} />
                )}
              </div>
            </Card>

            <Card title={t('forms.builder.spam')} titleAs="h2">
              <p className="muted">{t('forms.builder.spamAlways')}</p>
              <div className="forms-grid">
                <TextField
                  label={t('forms.builder.minSeconds')}
                  help={t('forms.builder.minSecondsHelp')}
                  type="number"
                  min={0}
                  max={60}
                  dir="ltr"
                  readOnly={readOnly}
                  value={String(draft.spam.minSeconds)}
                  onChange={(event) => change((current) => ({ ...current, spam: { ...current.spam, minSeconds: Math.max(0, Math.min(60, Number(event.target.value) || 0)) } }))}
                />
                <SelectField
                  label={t('forms.builder.challenge')}
                  value={draft.spam.challenge}
                  disabled={readOnly}
                  options={[
                    { value: 'none', label: t('forms.builder.challengeNone') },
                    { value: 'proof_of_work', label: t('forms.builder.challengePow') },
                  ]}
                  onChange={(event) => change((current) => ({ ...current, spam: { ...current.spam, challenge: event.target.value as 'none' | 'proof_of_work' } }))}
                />
                <SelectField
                  label={t('forms.builder.captcha')}
                  help={props.options.captchaLive ? undefined : t('forms.builder.captchaNotLive')}
                  value={draft.spam.captcha}
                  disabled={readOnly}
                  options={[
                    { value: 'none', label: t('forms.builder.captchaNone') },
                    { value: 'hcaptcha', label: 'hCaptcha', disabled: !props.options.captchaLive },
                    { value: 'turnstile', label: 'Cloudflare Turnstile', disabled: !props.options.captchaLive },
                  ]}
                  onChange={(event) => change((current) => ({ ...current, spam: { ...current.spam, captcha: event.target.value as 'none' } }))}
                />
              </div>
            </Card>
            {!readOnly && detail.status !== 'archived' && (
              <div className="forms-inline">
                <Button icon="delete" onClick={() => setArchiving(true)}>
                  {t('forms.builder.archive')}
                </Button>
              </div>
            )}
          </div>
          <aside className="form-builder-preview" aria-label={t('forms.builder.preview')}>
            <Card title={t('forms.builder.previewIn', { language: languageNames[editLang] })} titleAs="h2">
              <div className="form-preview-frame" dir={editLang === 'ar' ? 'rtl' : 'ltr'} lang={editLang}>
                <PublicFormView form={preview} preview />
              </div>
            </Card>
          </aside>
        </div>
      </TabPanel>
      <TabPanel tabsId="form" id="share" selected={tab === 'share'}>
        <ShareTab detail={detail} />
      </TabPanel>
      <TabPanel tabsId="form" id="answers" selected={tab === 'answers'}>
        {tab === 'answers' && <AnswersTab detail={detail} canExport={props.canExport} timeZone={props.timeZone} editLang={editLang} />}
      </TabPanel>
      <ConfirmDialog
        open={archiving}
        title={t('forms.builder.archiveTitle')}
        description={t('forms.builder.archiveText')}
        confirmLabel={t('forms.builder.archive')}
        busy={busy === 'archived'}
        onConfirm={() => void setStatus('archived')}
        onCancel={() => setArchiving(false)}
      />
    </>
  );
}

function FieldEditor(props: { field: FormField; index: number; editLang: FormLanguage; readOnly: boolean; taken: string[]; onChange: (update: (field: FormField) => void) => void }) {
  const { t } = useI18n();
  const tk = (key: string) => t(key.replace(/_/g, "-") as MessageKey);
  const { field, editLang, readOnly } = props;
  const dir = editLang === 'ar' ? 'rtl' : 'ltr';
  const number = (value: string) => (value.trim() === '' ? null : Number(value));
  return (
    <div className="forms-grid">
      {field.type !== 'hidden' && <TextField label={t('forms.field.label')} required dir={dir} value={field.label[editLang] ?? ''} readOnly={readOnly} onChange={(event) => props.onChange((item) => void (item.label = { ...item.label, [editLang]: event.target.value }))} />}
      <TextField
        label={t('forms.field.key')}
        help={t('forms.field.keyHelp')}
        dir="ltr"
        value={field.key}
        readOnly={readOnly}
        onChange={(event) => props.onChange((item) => void (item.key = event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40)))}
        error={props.taken.includes(field.key) ? t('forms.field.keyTaken') : undefined}
      />
      {field.type !== 'hidden' && field.type !== 'checkbox' && (
        <SelectField
          label={t('forms.field.maps')}
          help={t('forms.field.mapsHelp')}
          value={field.maps ?? ''}
          disabled={readOnly}
          options={[{ value: '', label: t('forms.field.mapsNone') }, ...FIELD_MAPS.map((map) => ({ value: map, label: tk(`forms.map.${map}`) }))]}
          onChange={(event) => props.onChange((item) => void (item.maps = (event.target.value || null) as FormField['maps']))}
        />
      )}
      {field.type !== 'hidden' && <CheckboxField label={t('forms.field.required')} checked={field.required} disabled={readOnly} onChange={(event) => props.onChange((item) => void (item.required = event.target.checked))} />}
      {field.type !== 'hidden' && <TextField label={t('forms.field.help')} dir={dir} value={field.help?.[editLang] ?? ''} readOnly={readOnly} onChange={(event) => props.onChange((item) => void (item.help = { ...(item.help ?? {}), [editLang]: event.target.value }))} />}
      {field.type === 'hidden' && <TextField label={t('forms.field.hiddenValue')} help={t('forms.field.hiddenHelp')} dir="ltr" value={field.value ?? ''} readOnly={readOnly} onChange={(event) => props.onChange((item) => void (item.value = event.target.value))} />}
      {WITH_LENGTH.includes(field.type) && (
        <>
          <TextField label={t('forms.field.minLength')} type="number" min={0} dir="ltr" value={field.minLength ?? ''} readOnly={readOnly} onChange={(event) => props.onChange((item) => void (item.minLength = number(event.target.value)))} />
          <TextField label={t('forms.field.maxLength')} type="number" min={1} dir="ltr" value={field.maxLength ?? ''} readOnly={readOnly} onChange={(event) => props.onChange((item) => void (item.maxLength = number(event.target.value)))} />
          {field.type === 'text' && <TextField label={t('forms.field.pattern')} help={t('forms.field.patternHelp')} dir="ltr" value={field.pattern ?? ''} readOnly={readOnly} onChange={(event) => props.onChange((item) => void (item.pattern = event.target.value || null))} />}
        </>
      )}
      {field.type === 'number' && (
        <>
          <TextField label={t('forms.field.min')} type="number" dir="ltr" value={field.min ?? ''} readOnly={readOnly} onChange={(event) => props.onChange((item) => void (item.min = number(event.target.value)))} />
          <TextField label={t('forms.field.max')} type="number" dir="ltr" value={field.max ?? ''} readOnly={readOnly} onChange={(event) => props.onChange((item) => void (item.max = number(event.target.value)))} />
        </>
      )}
      {field.type === 'phone' && <TextField label={t('forms.field.defaultCountry')} help={t('forms.field.defaultCountryHelp')} dir="ltr" maxLength={2} value={field.defaultCountry ?? ''} readOnly={readOnly} onChange={(event) => props.onChange((item) => void (item.defaultCountry = event.target.value.toUpperCase() || null))} />}
      {WITH_OPTIONS.includes(field.type) && (
        <div className="form-options">
          <p className="form-options-title">{t('forms.field.options')}</p>
          {(field.options ?? []).map((option, at) => (
            <div key={`${option.value}-${at}`} className="form-option-row">
              <TextField label={t('forms.field.optionLabel')} dir={dir} value={option.label[editLang] ?? ''} readOnly={readOnly} onChange={(event) => props.onChange((item) => void (item.options![at]!.label = { ...item.options![at]!.label, [editLang]: event.target.value }))} />
              <TextField label={t('forms.field.optionValue')} dir="ltr" value={option.value} readOnly={readOnly} onChange={(event) => props.onChange((item) => void (item.options![at]!.value = event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40)))} />
              {!readOnly && <IconButton icon="delete" label={t('forms.field.removeOption')} onClick={() => props.onChange((item) => void item.options!.splice(at, 1))} />}
            </div>
          ))}
          {!readOnly && (
            <Button size="sm" icon="add" onClick={() => props.onChange((item) => void (item.options = [...(item.options ?? []), { value: `option_${(item.options?.length ?? 0) + 1}`, label: { [editLang]: '' } }]))}>
              {t('forms.field.addOption')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function CopyBox(props: { label: string; value: string; multiline?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  async function copy() {
    try {
      await navigator.clipboard.writeText(props.value);
      toast.show({ tone: 'success', message: t('forms.share.copied') });
    } catch {
      toast.show({ tone: 'error', message: t('forms.share.copyFailed') });
    }
  }
  return (
    <div className="form-copy">
      {props.multiline ? <TextAreaField label={props.label} readOnly value={props.value} rows={3} dir="ltr" /> : <TextField label={props.label} readOnly value={props.value} dir="ltr" />}
      <Button size="sm" icon="copy" onClick={() => void copy()}>
        {t('forms.share.copy')}
      </Button>
    </div>
  );
}

function ShareTab(props: { detail: FormDetail }) {
  const { t } = useI18n();
  const { detail } = props;
  return (
    <div className="forms-stack">
      {detail.publishedVersion === null && <SupportBanner title={t('forms.share.notPublishedTitle')} text={t('forms.share.notPublishedText')} />}
      {detail.status === 'paused' && <SupportBanner title={t('forms.share.pausedTitle')} text={t('forms.share.pausedText')} />}
      <Card title={t('forms.share.hosted')} titleAs="h2">
        <p className="muted">{t('forms.share.hostedHelp')}</p>
        <CopyBox label={t('forms.share.link')} value={detail.hostedUrl} />
        {detail.publishedVersion !== null && (
          <p>
            <a href={detail.hostedUrl} target="_blank" rel="noopener">
              {t('forms.share.open')}
            </a>
          </p>
        )}
      </Card>
      <Card title={t('forms.share.embed')} titleAs="h2">
        <p className="muted">{t('forms.share.scriptHelp')}</p>
        <CopyBox label={t('forms.share.script')} value={detail.embed.script} multiline />
        <p className="muted">{t('forms.share.iframeHelp')}</p>
        <CopyBox label={t('forms.share.iframe')} value={detail.embed.iframe} multiline />
      </Card>
    </div>
  );
}

const CONSENT_TONE: Record<Submission['consentStatus'], 'success' | 'warning' | 'neutral' | 'info' | 'error'> = { none: 'neutral', recorded: 'success', pending: 'warning', confirmed: 'success', expired: 'error' };

function AnswersTab(props: { detail: FormDetail; canExport: boolean; timeZone: string; editLang: FormLanguage }) {
  const { t } = useI18n();
  const tk = (key: string) => t(key.replace(/_/g, "-") as MessageKey);
  const toast = useToast();
  const [page, setPage] = useState<SubmissionPage | null>(null);
  const [items, setItems] = useState<Submission[]>([]);
  const [failed, setFailed] = useState(false);

  const load = useCallback(
    async (cursor: string | null) => {
      const result = await api<SubmissionPage>(`/v1/forms/${props.detail.id}/submissions${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);
      if (!result.ok) {
        setFailed(true);
        return;
      }
      setPage(result.data);
      setItems((current) => (cursor ? [...current, ...result.data.items] : result.data.items));
    },
    [props.detail.id],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  async function download() {
    try {
      const response = await fetch(`/api/v1/forms/${props.detail.id}/submissions.csv`, { cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'form-answers.csv';
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.show({ tone: 'error', message: t('forms.answers.downloadFailed') });
    }
  }

  if (failed) return <EmptyState icon="warning" title={t('forms.answers.loadFailed')} />;
  if (!page) return <p className="muted">{t('forms.answers.loading')}</p>;
  const shown = (value: Submission['answers'][string] | undefined) => (Array.isArray(value) ? value.join(', ') : typeof value === 'boolean' ? (value ? t('forms.answers.yes') : t('forms.answers.no')) : (value ?? ''));
  const fieldColumns = page.fields
    .filter((field) => field.type !== 'hidden')
    .slice(0, 4)
    .map((field, at) => ({ id: `answer-${field.key}`, header: textIn(field.label as never, props.editLang, 'en') || field.key, value: (row: Submission) => shown(row.answers[field.key]), mobile: at === 0 ? ('title' as const) : at === 1 ? ('subtitle' as const) : undefined }));

  return (
    <div className="forms-stack">
      <div className="forms-answers-bar">
        <FactList
          facts={[
            { id: 'received', label: t('forms.answers.received'), value: String(props.detail.submissions) },
            { id: 'leads', label: t('forms.answers.leads'), value: String(props.detail.leads) },
            { id: 'blocked', label: t('forms.answers.blocked'), value: t('forms.answers.blockedValue', { spam: page.blocked.spam, duplicate: page.blocked.duplicate }) },
          ]}
        />
        <Button icon="export" onClick={() => void download()} disabled={!items.length}>
          {t('forms.answers.csv')}
        </Button>
      </div>
      {page.masked && <SupportBanner title={t('forms.answers.maskedTitle')} text={t('forms.answers.maskedText')} />}
      {!page.masked && !props.canExport && <p className="muted">{t('forms.answers.csvMasked')}</p>}
      {items.length === 0 ? (
        <EmptyState title={t('forms.answers.emptyTitle')} text={t('forms.answers.emptyText')} />
      ) : (
        <DataGrid
          label={t('forms.builder.tabAnswers')}
          rows={items}
          rowKey={(row) => row.id}
          columns={[
            { id: 'number', header: t('forms.answers.number'), value: (row) => row.number, align: 'end', desktopOnly: true },
            { id: 'when', header: t('forms.answers.when'), value: (row) => formatDateTime(t, row.receivedAt, props.timeZone), mobile: true },
            ...fieldColumns,
            { id: 'source', header: t('forms.answers.source'), value: (row) => [row.utm.utm_source, row.utm.utm_medium].filter(Boolean).join(' / '), desktopOnly: true },
            { id: 'campaign', header: t('forms.answers.campaign'), value: (row) => row.campaign?.name ?? row.utm.utm_campaign ?? '', desktopOnly: true },
            {
              id: 'consent',
              header: t('forms.answers.consent'),
              value: (row) => tk(`forms.consentStatus.${row.consentStatus}`),
              render: (row) => (
                <span className="forms-status">
                  <StatusChip tone={CONSENT_TONE[row.consentStatus]}>
                    {tk(`forms.consentStatus.${row.consentStatus}`)}
                    {row.consents.length > 0 && ` · ${row.consents.map((purpose) => tk(`forms.purpose.${purpose}`)).join(', ')}`}
                  </StatusChip>
                  {/* WD-89: boxes ticked next to a typed phone are kept on the answer, not recorded. */}
                  {row.consentsNotRecorded.length > 0 && (
                    <span className="muted">{t('forms.answers.notRecorded', { purposes: row.consentsNotRecorded.map((purpose) => tk(`forms.purpose.${purpose}`)).join(', ') })}</span>
                  )}
                </span>
              ),
              // WD-89: boxes ticked next to a typed phone are kept but not recorded.

            },
            {
              id: 'lead',
              header: t('forms.answers.lead'),
              value: (row) => (row.lead ? `${row.lead.score}${row.lead.mql ? ' MQL' : ''}` : ''),
              render: (row) =>
                row.lead ? (
                  <span className="forms-status">
                    <span>{t('forms.answers.score', { score: row.lead.score })}</span>
                    {row.lead.mql && <StatusChip tone="success">{t('forms.answers.mql')}</StatusChip>}
                  </span>
                ) : row.status === 'held_erased' ? (
                  <StatusChip tone="warning">{t('forms.answers.heldErased')}</StatusChip>
                ) : row.linkStatus !== 'linked' ? (
                  <StatusChip tone={row.linkStatus === 'awaiting_confirmation' ? 'warning' : 'neutral'}>{tk(`forms.linkStatus.${row.linkStatus}`)}</StatusChip>
                ) : null,
            },
            { id: 'contact', header: t('forms.answers.contact'), value: (row) => row.contact?.name ?? '', render: (row) => (row.contact ? <Link href={`/audience/${row.contact.id}`}>{row.contact.name || t('forms.answers.openContact')}</Link> : null), desktopOnly: true },
          ]}
        />
      )}
      {page.nextCursor && (
        <Button onClick={() => void load(page.nextCursor)}>{t('forms.answers.more')}</Button>
      )}
    </div>
  );
}
