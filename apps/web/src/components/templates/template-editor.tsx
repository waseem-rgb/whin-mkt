'use client';

import { DecisionNote } from '@/components/inbox/decision-note';
import { Button, buttonClass, Card, Chip, FactList, IconButton, Modal, PageHeader, SelectField, SideSheet, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ContentNav } from '@/components/content/content-nav';
import { ScoreCard } from '@/components/studio/score-card';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import type { Lang } from '@/lib/content';
import {
  type Button as TemplateButton,
  CATEGORIES,
  type Category,
  type Channel,
  CHANNEL_FIELDS,
  channelKey,
  fieldKey,
  type Preview,
  PUBLIC_VARIABLES,
  fixText,
  STATUS_TONES,
  statusKey,
  type TemplateBody,
  type TemplateDetail,
  type UsageOption,
  OPT_OUT_BUTTON_TEXT,
  VARIABLES,
  variableKey,
  WHATSAPP_BUTTON_CAPS,
  WHATSAPP_CONTENT_CATEGORY,
  type WhatsAppCategory,
} from '@/lib/templates';
import { AiRunLog } from './ai-run-log';
import { TemplateComments } from './template-comments';
import { TemplateChecks, TemplatePreview } from './template-preview';
import { HeaderMediaField, WhatsAppCategoryField, WhatsAppMetaCard } from './whatsapp-meta';

export type NewTarget = { brandId: string; brandName: string; channel: Channel; language: Lang; category: Category; name: string };

function emptyBody(channel: Channel): TemplateBody {
  const body: Record<string, string> = {};
  for (const field of CHANNEL_FIELDS[channel]) body[field.field] = '';
  return (channel === 'whatsapp' ? { ...body, buttons: [] } : body) as TemplateBody;
}

/** Variables a field may hold (none in WhatsApp footers and button texts; public content: no personal ones). */
function variablesFor(channel: Channel, field: string): readonly string[] {
  if ((channel === 'whatsapp' && field === 'footer') || field === 'buttonText' || field === 'buttonUrl') return [];
  return channel === 'social' || channel === 'landing_page' ? PUBLIC_VARIABLES : VARIABLES;
}

/**
 * M05-03: the template editor — the channel's fields with their limits, variables from the fixed
 * list (inserted where you type), a live preview on the channel with the brand kit and the sample
 * contact of the template's language (right to left for Arabic), the content checks, SMS parts,
 * WhatsApp placeholders for Meta. M05-04: status, Submit for approval, Withdraw, versions (an
 * approved one stays in use while a new Draft is written), comments and where it is used.
 */
export function TemplateEditor(props: { template: TemplateDetail | null; target?: NewTarget; timeZone: string; canEditContent: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const template = props.template;
  const channel = (template?.channel ?? props.target!.channel) as Channel;
  const language = (template?.language ?? props.target!.language) as Lang;
  const brandId = template?.brand.id ?? props.target!.brandId;
  const editable = template ? template.can.edit : props.canEditContent;
  const [name, setName] = useState(template?.name ?? props.target?.name ?? '');
  const [category, setCategory] = useState<Category>((template?.category ?? props.target?.category ?? 'promotional') as Category);
  // M07-02: a WhatsApp template has Meta's category; the M05 category follows it.
  const initialWhatsApp: WhatsAppCategory = template?.whatsappCategory ?? (category === 'promotional' ? 'marketing' : 'utility');
  const [whatsappCategory, setWhatsAppCategory] = useState<WhatsAppCategory>(initialWhatsApp);
  const effectiveCategory: Category = channel === 'whatsapp' ? WHATSAPP_CONTENT_CATEGORY[whatsappCategory] : category;
  const [body, setBody] = useState<TemplateBody>(template ? { ...emptyBody(channel), ...template.latest.body } : emptyBody(channel));
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<Preview | null>(template?.preview ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [focused, setFocused] = useState<string>('body');
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [linking, setLinking] = useState(false);
  const [runLog, setRunLog] = useState(false);
  const inputs = useRef<Record<string, HTMLInputElement | HTMLTextAreaElement | null>>({});
  // M06-02: an email built from blocks is written in the email builder (its body is the blocks' words).
  const blockBuilt = channel === 'email' && Boolean(template?.latest.body.blocks);

  const savedBody = useMemo(() => (template ? JSON.stringify({ ...emptyBody(channel), ...template.latest.body }) : ''), [template, channel]);
  const dirty = !template || JSON.stringify(body) !== savedBody || name !== template.name || category !== template.category || (channel === 'whatsapp' && whatsappCategory !== initialWhatsApp);

  // The live preview: the API renders and checks what is typed (nothing is saved).
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      void api<Preview>('/v1/templates/preview', { method: 'POST', body: { brandId, channel, language, category: effectiveCategory, body } }).then((result) => {
        if (live && result.ok) setPreview(result.data);
      });
    }, 400);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [body, brandId, channel, language, effectiveCategory]);

  function setField(field: string, value: string) {
    setBody((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [`body.${field}`]: '' }));
  }

  function insert(variable: string) {
    const field = variablesFor(channel, focused).includes(variable) ? focused : CHANNEL_FIELDS[channel].find((item) => variablesFor(channel, item.field).includes(variable))?.field;
    if (!field) return;
    const element = inputs.current[field];
    const current = (body[field] as string | undefined) ?? '';
    const token = `{{${variable}}}`;
    const start = element?.selectionStart ?? current.length;
    const end = element?.selectionEnd ?? current.length;
    setField(field, current.slice(0, start) + token + current.slice(end));
    window.requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function setButton(index: number, change: Partial<TemplateButton>) {
    setBody((current) => ({ ...current, buttons: (current.buttons ?? []).map((button, i) => (i === index ? { ...button, ...change } : button)) }));
  }

  async function save() {
    setBusy('save');
    setProblem(null);
    const payload = { name, category: effectiveCategory, ...(channel === 'whatsapp' && { whatsappCategory }), body, ...(note.trim() && { note: note.trim() }) };
    const result = template
      ? await api<TemplateDetail>(`/v1/templates/${template.id}`, { method: 'PUT', body: payload })
      : await api<TemplateDetail>('/v1/templates', { method: 'POST', body: { ...payload, brandId, channel, language } });
    setBusy(null);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      setProblem(result.problem.message);
      return;
    }
    setErrors({});
    setNote('');
    toast.show({ tone: 'success', message: template && result.data.version > template.version ? t('templates.savedVersion', { version: result.data.version }) : t('templates.saved') });
    if (!template) router.push(`/content/templates/${result.data.id}`);
    else router.refresh();
  }

  async function act(action: 'submit' | 'withdraw' | 'duplicate') {
    setBusy(action);
    setProblem(null);
    const result = await api<{ id?: string; name?: string }>(`/v1/templates/${template!.id}/${action}`, { method: 'POST', body: {} });
    setBusy(null);
    setConfirmWithdraw(false);
    if (!result.ok) {
      setProblem(result.problem.message);
      return;
    }
    if (action === 'duplicate') {
      toast.show({ tone: 'success', message: t('templates.duplicated', { name: result.data.name ?? '' }) });
      router.push(`/content/templates/${result.data.id}`);
      return;
    }
    toast.show({ tone: 'success', message: t(action === 'submit' ? 'templates.submitted' : 'templates.withdrawn') });
    router.refresh();
  }

  /** M05-05: the AI chip of an AI draft — Accept keeps it, Dismiss archives it. */
  async function decideAi(decision: 'accepted' | 'dismissed') {
    setBusy(`ai-${decision}`);
    const result = await api(`/v1/templates/${template!.id}/ai-draft`, { method: 'POST', body: { decision } });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem.message);
      return;
    }
    toast.show({ tone: decision === 'accepted' ? 'success' : 'info', message: t(decision === 'accepted' ? 'templates.ai.acceptedToast' : 'templates.ai.dismissedToast') });
    if (decision === 'dismissed') router.push('/content/templates');
    else router.refresh();
  }

  async function unlink(usageId: string) {
    const result = await api(`/v1/templates/${template!.id}/usages/${usageId}`, { method: 'DELETE' });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('templates.usage.removed') });
    router.refresh();
  }

  const latest = template?.latest;
  const facts = template
    ? [
        { id: 'brand', label: t('templates.field.brandId'), value: <bdi>{template.brand.name}</bdi> },
        { id: 'channel', label: t('templates.field.channel'), value: t(channelKey(channel)) },
        { id: 'language', label: t('templates.field.language'), value: t(`content.lang.${language}` as MessageKey) },
        { id: 'version', label: t('templates.field.version'), value: <span className="num">{template.version}</span> },
        ...(template.approvedVersion !== null ? [{ id: 'approved', label: t('templates.approvedVersion'), value: <span className="num">{template.approvedVersion}</span> }] : []),
        ...(latest?.submittedBy ? [{ id: 'submitted', label: t('templates.submittedBy'), value: `${latest.submittedBy} · ${formatDateTime(t, latest.submittedAt!, props.timeZone)}` }] : []),
        ...(latest?.decidedBy && latest.status !== 'draft' ? [{ id: 'decided', label: t(latest.status === 'approved' ? 'templates.approvedBy' : 'templates.rejectedBy'), value: `${latest.decidedBy} · ${formatDateTime(t, latest.decidedAt!, props.timeZone)}` }] : []),
      ]
    : [];

  const title = template ? template.name : t('templates.newTitle');
  return (
    <>
      <PageHeader
        linkAs={Link}
        breadcrumbs={[
          { label: t('templates.title'), href: '/content/templates' },
          { label: title },
        ]}
        title={title}
        subtitle={template ? t('templates.editorSubtitle', { brand: template.brand.name, channel: t(channelKey(channel)) }) : props.target?.brandName}
        actions={
          <>
            {template && channel === 'email' && (
              <Link className={buttonClass('outline')} href={`/content/templates/${template.id}/builder`}>
                {t(blockBuilt ? 'emailBuilder.open' : 'emailBuilder.convert')}
              </Link>
            )}
            {template?.can.duplicate && (
              <Button variant="tertiary" icon="copy" loading={busy === 'duplicate'} onClick={() => void act('duplicate')}>
                {t('templates.duplicate')}
              </Button>
            )}
            {template?.can.withdraw && (
              <Button variant="tertiary" icon="cancel" onClick={() => setConfirmWithdraw(true)}>
                {t('templates.withdraw')}
              </Button>
            )}
            {template?.can.submit && (
              <Button icon="submit" loading={busy === 'submit'} disabled={dirty} onClick={() => void act('submit')}>
                {t('templates.submit')}
              </Button>
            )}
            {editable && (
              <Button variant="primary" icon="save" loading={busy === 'save'} disabled={!dirty} onClick={() => void save()}>
                {template ? t('templates.save') : t('templates.create')}
              </Button>
            )}
          </>
        }
      />
      <ContentNav />
      {problem && (
        <p className="tpl-error" role="alert">
          {problem}
        </p>
      )}
      {template && (
        <div className="tpl-status">
          <StatusChip tone={STATUS_TONES[template.status]} icon={template.status === 'awaiting_approval' ? 'clock' : undefined}>
            {t(statusKey(template.status))}
          </StatusChip>
          {template.status === 'awaiting_approval' && <span className="content-muted">{t('templates.waitingNote')}</span>}
          {template.status === 'draft' && template.approvedVersion !== null && <span className="content-muted">{t('templates.approvedStaysNote', { version: template.approvedVersion })}</span>}
          {template.status === 'draft' && dirty && template.can.submit && <span className="content-muted">{t('templates.saveFirst')}</span>}
          {template.sample && <Chip icon="info">{t('templates.sample')}</Chip>}
          {latest?.aiDraft && <Chip icon="ai">{t('templates.ai.marker')}</Chip>}
        </div>
      )}
      {template && latest?.aiDraft && (
        <div className="tpl-ai-draft">
          <AiChip
            title={t('templates.ai.editorChip')}
            confidence={latest.aiDraft.confidence}
            reasons={[...latest.aiDraft.reasons, ...latest.aiDraft.fixes.map((fix) => fixText(t, fix))]}
            labels={{
              level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') },
              why: t('copilot.chip.why'),
              accept: t('templates.ai.accept'),
              change: t('templates.ai.change'),
              dismiss: t('copilot.chip.dismiss'),
              accepted: t('templates.ai.accepted'),
            }}
            state={latest.aiDraft.review === 'accepted' ? 'accepted' : 'open'}
            busy={busy?.startsWith('ai-')}
            onAccept={template.can.decideAiDraft ? () => void decideAi('accepted') : undefined}
            onChange={() => inputs.current.body?.focus()}
            onDismiss={() => void decideAi('dismissed')}
          >
            <p className="content-muted">{t('templates.ai.editorText')}</p>
          </AiChip>
          {template?.can.viewRun && (
            <div className="tpl-draft-actions">
              <Button variant="tertiary" size="sm" icon="info" onClick={() => setRunLog(true)}>
                {t('templates.ai.runLog')}
              </Button>
            </div>
          )}
          {runLog && <AiRunLog runId={latest.aiDraft.runId} onClose={() => setRunLog(false)} />}
        </div>
      )}
      {/* WF review: a sent-back version is a draft again; the approver's note shows here too. */}
      {template && latest?.status === 'draft' && <DecisionNote recordType="content_template" recordId={template.id} refreshKey={String(latest.version)} />}
      {latest?.status === 'rejected' && latest.decisionReason && (
        <p className="tpl-rejected" role="status">
          <strong>{t('templates.rejectedReason', { name: latest.decidedBy ?? '' })}</strong> <bdi>{latest.decisionReason}</bdi>
        </p>
      )}
      <div className="tpl-editor">
        <div className="tpl-editor-main">
          <Card title={t('templates.content')} icon="edit">
            <div className="content-form">
              <TextField label={t('templates.field.name')} value={name} readOnly={!editable} error={errors.name} maxLength={120} onChange={(event) => setName(event.target.value)} />
              {channel === 'whatsapp' ? (
                <WhatsAppCategoryField
                  templateId={template?.id ?? null}
                  value={whatsappCategory}
                  locked={Boolean(template) && template?.can.changeCategory === false}
                  editable={editable}
                  canSuggest={props.canEditContent}
                  onChange={setWhatsAppCategory}
                />
              ) : (
                <SelectField
                  label={t('templates.field.category')}
                  help={template && template.can.changeCategory === false && editable ? t('templates.categoryLocked') : t('templates.categoryHelp')}
                  value={category}
                  disabled={!editable || (Boolean(template) && template?.can.changeCategory === false)}
                  options={CATEGORIES.map((value) => ({ value, label: t(`templates.category.${value}` as MessageKey) }))}
                  onChange={(event) => setCategory(event.target.value as Category)}
                />
              )}
              {editable && (
                <div className="tpl-variables">
                  <p className="content-muted">{t('templates.variables.help')}</p>
                  <div className="content-chips" role="group" aria-label={t('templates.variables.title')}>
                    {variablesFor(channel, 'body').map((variable) => (
                      <Button key={variable} size="sm" variant="tertiary" onClick={() => insert(variable)} aria-label={t('templates.variables.insert', { name: t(variableKey(variable)) })}>
                        <span dir="ltr">{`{{${variable}}}`}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              <div dir={language === 'ar' ? 'rtl' : 'ltr'} lang={language} className="content-form">
                {blockBuilt && (
                  <p className="content-muted" role="note">
                    {t('emailBuilder.editorNote')}
                  </p>
                )}
                {CHANNEL_FIELDS[channel].filter((spec) => !(blockBuilt && spec.field === 'body')).map((spec) => {
                  const value = (body[spec.field] as string | undefined) ?? '';
                  const common = {
                    label: t(fieldKey(spec.field)),
                    required: spec.required,
                    readOnly: !editable,
                    value,
                    maxLength: spec.max,
                    error: errors[`body.${spec.field}`] || undefined,
                    help: t('templates.counter', { n: [...value].length, max: spec.max }),
                    onFocus: () => setFocused(spec.field),
                  };
                  return spec.multiline ? (
                    <TextAreaField key={spec.field} {...common} rows={spec.field === 'body' && channel === 'email' ? 10 : 5} {...({ ref: (element: HTMLTextAreaElement | null) => void (inputs.current[spec.field] = element) } as object)} onChange={(event) => setField(spec.field, event.target.value)} />
                  ) : (
                    <TextField key={spec.field} {...common} dir={spec.field === 'buttonUrl' ? 'ltr' : undefined} {...({ ref: (element: HTMLInputElement | null) => void (inputs.current[spec.field] = element) } as object)} onChange={(event) => setField(spec.field, event.target.value)} />
                  );
                })}
                {channel === 'whatsapp' && <HeaderMediaField brandId={brandId} value={body.headerMedia} editable={editable} onChange={(headerMedia) => setBody((current) => ({ ...current, headerMedia }))} />}
                {channel === 'whatsapp' && (
                  <fieldset className="tpl-buttons">
                    <legend>{t('templates.field.buttons')}</legend>
                    <p className="content-muted">{t('templates.buttons.help')}</p>
                    {(body.buttons ?? []).map((button, index) => (
                      <div key={index} className="tpl-button-row">
                        <SelectField
                          label={t('templates.buttons.type')}
                          value={button.type}
                          disabled={!editable}
                          options={[
                            { value: 'quick_reply', label: t('templates.buttons.quickReply') },
                            { value: 'url', label: t('templates.buttons.url') },
                            { value: 'phone', label: t('whatsapp.button.phone') },
                          ]}
                          onChange={(event) => setButton(index, { type: event.target.value as TemplateButton['type'] })}
                        />
                        <TextField label={t('templates.buttons.text')} value={button.text} readOnly={!editable} maxLength={25} error={errors[`body.buttons.${index}.text`] || undefined} onChange={(event) => setButton(index, { text: event.target.value })} />
                        {button.type === 'phone' && <TextField label={t('whatsapp.button.phoneNumber')} dir="ltr" inputMode="tel" value={button.phone ?? ''} readOnly={!editable} error={errors[`body.buttons.${index}.phone`] || undefined} onChange={(event) => setButton(index, { phone: event.target.value })} />}
                        {button.type === 'url' && <TextField label={t('templates.buttons.link')} dir="ltr" value={button.url} readOnly={!editable} error={errors[`body.buttons.${index}.url`] || undefined} onChange={(event) => setButton(index, { url: event.target.value })} />}
                        {editable && <IconButton icon="delete" label={t('templates.buttons.remove', { n: index + 1 })} onClick={() => setBody((current) => ({ ...current, buttons: (current.buttons ?? []).filter((_, i) => i !== index) }))} />}
                      </div>
                    ))}
                    {editable && (
                      <div className="tpl-draft-actions">
                        {(body.buttons ?? []).length < WHATSAPP_BUTTON_CAPS.all && (
                          <Button size="sm" icon="add" onClick={() => setBody((current) => ({ ...current, buttons: [...(current.buttons ?? []), { type: 'quick_reply', text: '', url: '' }] }))}>
                            {t('templates.buttons.add')}
                          </Button>
                        )}
                        {whatsappCategory === 'marketing' && !(body.buttons ?? []).some((button) => button.type === 'quick_reply' && button.text === OPT_OUT_BUTTON_TEXT[language]) && (body.buttons ?? []).length < WHATSAPP_BUTTON_CAPS.all && (
                          <Button size="sm" variant="tertiary" icon="add" onClick={() => setBody((current) => ({ ...current, buttons: [...(current.buttons ?? []), { type: 'quick_reply', text: OPT_OUT_BUTTON_TEXT[language], url: '' }] }))}>
                            {t('whatsapp.button.addOptOut')}
                          </Button>
                        )}
                      </div>
                    )}
                  </fieldset>
                )}
              </div>
              {editable && template && <TextField label={t('templates.field.note')} help={t('templates.noteHelp')} value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />}
            </div>
          </Card>
          {template && (
            <Card title={t('templates.versions')} icon="recent">
              <ul className="tpl-versions">
                {template.versions.map((version) => (
                  <li key={version.version}>
                    <span className="num">{t('templates.versionN', { version: version.version })}</span>
                    <StatusChip tone={STATUS_TONES[version.status]}>{t(statusKey(version.status))}</StatusChip>
                    <span className="content-muted">
                      {t('templates.savedByAt', { name: version.savedBy, when: formatDateTime(t, version.savedAt, props.timeZone) })}
                      {version.note ? ` · ${version.note}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {template && <TemplateComments templateId={template.id} versions={template.versions.map((version) => version.version)} current={template.version} canComment={template.can.comment} timeZone={props.timeZone} />}
        </div>
        <div className="tpl-editor-side">
          <Card title={t('templates.preview.title')} icon="view">
            <p className="content-muted">{t('templates.preview.sample', { language: t(`content.lang.${language}` as MessageKey) })}</p>
            {preview ? <TemplatePreview channel={channel} preview={preview} /> : <p className="content-muted">{t('templates.loading')}</p>}
            {preview?.sms && (
              <p className="tpl-sms" aria-live="polite">
                {t('templates.sms.info', { n: preview.sms.characters, encoding: t(preview.sms.encoding === 'gsm7' ? 'templates.sms.gsm7' : 'templates.sms.ucs2'), parts: preview.sms.segments, per: preview.sms.perSegment })}
              </p>
            )}
            {preview?.whatsapp && preview.whatsapp.body.length > 0 && (
              <div className="tpl-meta-mapping">
                <p className="content-muted">{t('templates.whatsapp.mapping')}</p>
                <ul>
                  {[...preview.whatsapp.header.map((item) => ({ ...item, part: 'header' })), ...preview.whatsapp.body.map((item) => ({ ...item, part: 'body' }))].map((item) => (
                    <li key={`${item.part}-${item.position}`}>
                      <span dir="ltr" className="num">{`{{${item.position}}}`}</span> → <span dir="ltr">{`{{${item.variable}}}`}</span> <span className="content-muted">({t(fieldKey(item.part))})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
          <Card title={t('templates.check.title')} icon="security">
            {preview ? <TemplateChecks channel={channel} preview={preview} /> : null}
          </Card>
          {template && (channel === 'email' || channel === 'whatsapp' || channel === 'sms') && <ScoreCard templateId={template.id} channel={channel} dirty={dirty} />}
          {template && channel === 'whatsapp' && <WhatsAppMetaCard templateId={template.id} timeZone={props.timeZone} dirty={dirty} />}
          {template && (
            <Card title={t('templates.details')} icon="info">
              <FactList facts={facts} />
            </Card>
          )}
          {template && (
            <Card title={t('templates.usage.title')} icon="branch">
              <p className="content-muted">{t(template.approvedOnly ? 'templates.usage.helpOn' : 'templates.usage.helpOff')}</p>
              {template.usages.length === 0 ? (
                <p className="content-muted">{t('templates.usage.none')}</p>
              ) : (
                <ul className="tpl-usages">
                  {template.usages.map((usage) => (
                    <li key={usage.id}>
                      <span>
                        <bdi>{usage.campaign.name}</bdi> · <bdi>{usage.label}</bdi>
                        {usage.variant ? ` · ${t('templates.usage.variant', { label: usage.variant })}` : ''}
                      </span>
                      <StatusChip tone={STATUS_TONES[usage.versionStatus]}>{t('templates.usage.version', { version: usage.version, status: t(statusKey(usage.versionStatus)) })}</StatusChip>
                      {template.can.link && <IconButton icon="delete" label={t('templates.usage.remove', { name: usage.label })} onClick={() => void unlink(usage.id)} />}
                    </li>
                  ))}
                </ul>
              )}
              {template.can.link && (
                <Button size="sm" icon="add" onClick={() => setLinking(true)}>
                  {t('templates.usage.add')}
                </Button>
              )}
            </Card>
          )}
        </div>
      </div>
      {template && linking && <LinkSheet template={template} onClose={() => setLinking(false)} />}
      <Modal
        open={confirmWithdraw}
        onClose={() => setConfirmWithdraw(false)}
        icon="warning"
        title={t('templates.withdrawTitle')}
        description={t('templates.withdrawText')}
        footer={
          <>
            <Button onClick={() => setConfirmWithdraw(false)}>{t('templates.cancel')}</Button>
            <Button variant="danger" icon="cancel" loading={busy === 'withdraw'} onClick={() => void act('withdraw')}>
              {t('templates.withdraw')}
            </Button>
          </>
        }
      />
    </>
  );
}

/** "Use in a campaign": an activity or an A/B test variant of the brand's campaigns on this channel, and the version. */
function LinkSheet(props: { template: TemplateDetail; onClose: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<{ options: UsageOption[]; versions: { version: number; status: string }[] } | null>(null);
  const [target, setTarget] = useState('');
  const [variant, setVariant] = useState('A');
  const [version, setVersion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<{ options: UsageOption[]; versions: { version: number; status: string }[] }>(`/v1/templates/${props.template.id}/usage-options`).then((result) => {
      if (result.ok) {
        setData(result.data);
        setTarget(result.data.options[0] ? `${result.data.options[0].type}:${result.data.options[0].id}` : '');
      }
    });
  }, [props.template.id]);

  const option = data?.options.find((item) => `${item.type}:${item.id}` === target);

  async function link() {
    if (!option) return;
    setBusy(true);
    const result = await api(`/v1/templates/${props.template.id}/usages`, {
      method: 'POST',
      body: { type: option.type, targetId: option.id, ...(option.type === 'ab_variant' && { variant }), ...(version && { version: Number(version) }) },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.problem.message);
      return;
    }
    toast.show({ tone: 'success', message: t('templates.usage.added') });
    props.onClose();
    router.refresh();
  }

  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={t('templates.usage.add')}
      description={t('templates.usage.sheetText')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('templates.cancel')}</Button>
          <Button variant="primary" icon="check" loading={busy} disabled={!option} onClick={() => void link()}>
            {t('templates.usage.link')}
          </Button>
        </>
      )}
    >
      <div className="content-form">
        {!data ? (
          <p className="content-muted">{t('templates.loading')}</p>
        ) : data.options.length === 0 ? (
          <p className="content-muted">{t('templates.usage.noOptions')}</p>
        ) : (
          <>
            <SelectField
              label={t('templates.usage.target')}
              value={target}
              options={data.options.map((item) => ({ value: `${item.type}:${item.id}`, label: `${item.campaign.name} · ${item.label}${item.type === 'ab_variant' ? ` (${t('templates.usage.abTest')})` : ''}` }))}
              onChange={(event) => setTarget(event.target.value)}
            />
            {option?.type === 'ab_variant' && <SelectField label={t('templates.usage.variantLabel')} value={variant} options={option.variants.map((label) => ({ value: label, label }))} onChange={(event) => setVariant(event.target.value)} />}
            <SelectField
              label={t('templates.field.version')}
              value={version}
              options={[{ value: '', label: t('templates.usage.versionDefault') }, ...data.versions.map((item) => ({ value: String(item.version), label: `${t('templates.versionN', { version: item.version })} · ${t(statusKey(item.status as never))}` }))]}
              onChange={(event) => setVersion(event.target.value)}
            />
          </>
        )}
        {error && (
          <p className="tpl-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </SideSheet>
  );
}
