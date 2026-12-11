'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, SelectField, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type Block, type BlockPreview, type BlockText, type Language, LANGUAGES, keyPart, NEXT_STATUS, type PersonalOptions, type RuleKind, STATUS_TONE, type Variant } from '@/lib/personal';

const URL_HINT = 'https://';
type TextDraft = { title: string; text: string; button: string; url: string; imageUrl: string };
type VariantDraft = { id: string; name: string; kind: RuleKind; value: string; content: Record<Language, TextDraft> };
type Draft = { brandId: string; key: string; name: string; controlPct: string; variants: VariantDraft[] };

const emptyText = (): TextDraft => ({ title: '', text: '', button: '', url: '', imageUrl: '' });
const emptyTexts = (): Record<Language, TextDraft> => ({ en: emptyText(), ar: emptyText(), hi: emptyText() });
const newVariant = (kind: RuleKind): VariantDraft => ({ id: '', name: '', kind, value: '', content: emptyTexts() });
const blank = (brandId: string): Draft => ({ brandId, key: '', name: '', controlPct: '10', variants: [newVariant('default')] });
const toDraft = (block: Block): Draft => ({
  brandId: block.brandId,
  key: block.key,
  name: block.name,
  controlPct: String(block.controlPct),
  variants: block.variants.map((variant) => ({
    id: variant.id,
    name: variant.name,
    kind: variant.rule.kind,
    value: variant.rule.value ?? '',
    content: Object.fromEntries(LANGUAGES.map((language) => [language, fromText(variant.content[language])])) as Record<Language, TextDraft>,
  })),
});
function fromText(text: BlockText | undefined): TextDraft {
  return { title: text?.title ?? '', text: text?.text ?? '', button: text?.button ?? '', url: text?.url ?? '', imageUrl: text?.imageUrl ?? '' };
}
/** The texts a person typed (empty languages left out). */
export function textsOf(content: Record<Language, TextDraft>) {
  return Object.fromEntries(
    LANGUAGES.filter((language) => content[language].title.trim() || content[language].text.trim()).map((language) => [
      language,
      { title: content[language].title, text: content[language].text, button: content[language].button || null, url: content[language].url || null, imageUrl: content[language].imageUrl || null },
    ]),
  );
}

/** The label of a rule's value (bands, channels, languages, segments; products as typed). */
export function useRuleLabel(options: PersonalOptions) {
  const { t } = useI18n();
  return (kind: RuleKind, value: string | null) => {
    if (kind === 'default' || !value) return t('personal.rule.default');
    if (kind === 'segment') return options.audiences.find((item) => item.id === value)?.name ?? '–';
    if (kind === 'affinity') return value;
    return t(`personal.value.${keyPart(kind)}.${value}` as MessageKey);
  };
}

/** The EN/AR/HI text fields of a block version or an offer. */
export function TextFields(props: { content: Record<Language, TextDraft>; onChange: (language: Language, field: keyof TextDraft, value: string) => void; errors: Record<string, string>; field: string }) {
  const { t } = useI18n();
  return (
    <>
      {LANGUAGES.map((language) => (
        <fieldset key={language} className="personal-form" dir={language === 'ar' ? 'rtl' : 'ltr'} lang={language}>
          <legend>{t(`personal.lang.${language}` as MessageKey)}</legend>
          <div className="personal-row">
            <TextField label={t('personal.text.title')} value={props.content[language].title} maxLength={80} onChange={(event) => props.onChange(language, 'title', event.target.value)} error={props.errors[`${props.field}.${language}.title`]} />
            <TextField label={t('personal.text.button')} value={props.content[language].button} maxLength={30} onChange={(event) => props.onChange(language, 'button', event.target.value)} error={props.errors[`${props.field}.${language}.button`]} />
          </div>
          <TextAreaField wide rows={2} label={t('personal.text.text')} value={props.content[language].text} maxLength={500} onChange={(event) => props.onChange(language, 'text', event.target.value)} error={props.errors[`${props.field}.${language}.text`]} />
          <div className="personal-row">
            <TextField label={t('personal.text.url')} placeholder={URL_HINT} value={props.content[language].url} onChange={(event) => props.onChange(language, 'url', event.target.value)} error={props.errors[`${props.field}.${language}.url`]} />
            <TextField label={t('personal.text.imageUrl')} placeholder={URL_HINT} value={props.content[language].imageUrl} onChange={(event) => props.onChange(language, 'imageUrl', event.target.value)} error={props.errors[`${props.field}.${language}.imageUrl`]} />
          </div>
        </fieldset>
      ))}
    </>
  );
}

/** M26-01: content blocks with versions per person, their status and a preview for a person. */
export function BlocksTab(props: { items: Block[]; options: PersonalOptions }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState(props.items);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [previewing, setPreviewing] = useState<{ block: Block; contact: string; answer: BlockPreview | null; problem: ApiProblem | null } | null>(null);
  const errors = fieldErrors(problem);
  const ruleLabel = useRuleLabel(props.options);
  const brandName = (id: string) => props.options.brands.find((brand) => brand.id === id)?.name ?? '–';
  const canEdit = props.options.can.edit;

  function replace(block: Block) {
    setItems((list) => (block.status === 'archived' ? list.filter((item) => item.id !== block.id) : list.some((item) => item.id === block.id) ? list.map((item) => (item.id === block.id ? block : item)) : [block, ...list]));
  }

  async function save() {
    if (!editing) return;
    const draft = editing.draft;
    setBusy('save');
    setProblem(null);
    const variants = draft.variants.map((variant) => ({ ...(variant.id ? { id: variant.id } : {}), name: variant.name, rule: { kind: variant.kind, value: variant.kind === 'default' ? null : variant.value }, content: textsOf(variant.content) }));
    const body = { ...(editing.id ? {} : { brandId: draft.brandId, key: draft.key }), name: draft.name, controlPct: Number(draft.controlPct), variants };
    const result = await api<Block>(editing.id ? `/v1/personal/blocks/${editing.id}` : '/v1/personal/blocks', { method: editing.id ? 'PUT' : 'POST', body });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    replace(result.data);
    setEditing(null);
    toast.show({ tone: 'success', message: t('personal.saved') });
  }

  async function move(block: Block, status: Exclude<Block['status'], 'draft'>) {
    setBusy(`${block.id}:${status}`);
    const result = await api<Block>(`/v1/personal/blocks/${block.id}/status`, { method: 'POST', body: { status } });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    replace(result.data);
  }

  async function preview() {
    if (!previewing) return;
    setBusy('preview');
    const result = await api<BlockPreview>(`/v1/personal/blocks/${previewing.block.id}/preview?contact=${encodeURIComponent(previewing.contact)}`);
    setBusy(null);
    setPreviewing({ ...previewing, answer: result.ok ? result.data : null, problem: result.ok ? null : result.problem });
  }

  const set = (change: Partial<Draft>) => setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...change } } : current));
  const setVariant = (index: number, change: Partial<VariantDraft>) => set({ variants: editing!.draft.variants.map((variant, at) => (at === index ? { ...variant, ...change } : variant)) });
  const setText = (index: number, language: Language, field: keyof TextDraft, value: string) => {
    const variant = editing!.draft.variants[index]!;
    setVariant(index, { content: { ...variant.content, [language]: { ...variant.content[language], [field]: value } } });
  };

  const columns: GridColumn<Block>[] = [
    { id: 'name', header: t('personal.col.name'), value: (row) => row.name, mobile: 'title', pinned: true },
    { id: 'variable', header: t('personal.col.variable'), value: (row) => row.variable, render: (row) => <span className="personal-code">{row.variable}</span> },
    { id: 'brand', header: t('personal.col.brand'), value: (row) => brandName(row.brandId), desktopOnly: true },
    { id: 'versions', header: t('personal.col.versions'), value: (row) => row.variants.length, render: (row) => row.variants.map((variant) => variant.name).join(' · ') },
    { id: 'control', header: t('personal.col.control'), value: (row) => row.controlPct, render: (row) => t('personal.controlShare', { n: row.controlPct }), desktopOnly: true },
    { id: 'status', header: t('personal.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={STATUS_TONE[row.status]}>{t(`personal.status.${row.status}` as MessageKey)}</StatusChip>, mobile: 'subtitle' },
    {
      id: 'actions',
      header: t('personal.col.actions'),
      render: (row) => (
        <span className="personal-actions">
          {props.options.can.preview && (
            <Button size="sm" variant="tertiary" onClick={() => setPreviewing({ block: row, contact: '', answer: null, problem: null })}>
              {t('personal.preview.open')}
            </Button>
          )}
          {canEdit && (
            <Button size="sm" variant="tertiary" onClick={() => setEditing({ id: row.id, draft: toDraft(row) })}>
              {t('personal.edit')}
            </Button>
          )}
          {canEdit &&
            NEXT_STATUS[row.status].map((status) => (
              <Button key={status} size="sm" variant="outline" loading={busy === `${row.id}:${status}`} onClick={() => void move(row, status)}>
                {t(`personal.to.${status}` as MessageKey)}
              </Button>
            ))}
        </span>
      ),
    },
  ];

  const draft = editing?.draft;
  const ruleKinds = props.options.ruleKinds.filter((kind) => kind !== 'default');
  return (
    <div className="personal-stack">
      <Card
        title={t('personal.blocks.title')}
        titleAs="h2"
        actions={
          canEdit && !editing && props.options.brands.length > 0 ? (
            <Button variant="primary" onClick={() => setEditing({ id: null, draft: blank(props.options.brands[0]!.id) })}>
              {t('personal.blocks.new')}
            </Button>
          ) : undefined
        }
      >
        <p className="personal-muted">{t('personal.blocks.intro')}</p>
        {items.length === 0 ? <EmptyState title={t('personal.blocks.empty')} text={t('personal.blocks.emptyText')} /> : <DataGrid label={t('personal.blocks.title')} columns={columns} rows={items} rowKey={(row) => row.id} total={items.length} />}
      </Card>

      {previewing && (
        <Card title={t('personal.preview.title', { name: previewing.block.name })} titleAs="h2">
          <div className="personal-form">
            <div className="personal-row">
              <TextField label={t('personal.preview.contact')} value={previewing.contact} onChange={(event) => setPreviewing({ ...previewing, contact: event.target.value })} error={previewing.problem ? previewing.problem.message : undefined} />
            </div>
            <div className="personal-actions">
              <Button variant="tertiary" onClick={() => setPreviewing(null)}>
                {t('personal.close')}
              </Button>
              <Button variant="primary" loading={busy === 'preview'} disabled={!previewing.contact.trim()} onClick={() => void preview()}>
                {t('personal.preview.run')}
              </Button>
            </div>
            {previewing.answer && (
              <div className="personal-version" aria-live="polite">
                <p>
                  <strong>{t('personal.preview.version', { name: previewing.answer.version.name })}</strong>{' '}
                  <StatusChip tone={previewing.answer.arm === 'personal' ? 'success' : 'neutral'}>{t(`personal.arm.${previewing.answer.arm}` as MessageKey)}</StatusChip>
                </p>
                <p className="personal-muted">{t(`personal.reason.${keyPart(previewing.answer.reason.code)}` as MessageKey, { rule: previewing.answer.reason.rule ? `${t(`personal.rule.${keyPart(previewing.answer.reason.rule.kind)}` as MessageKey)}: ${ruleLabel(previewing.answer.reason.rule.kind, previewing.answer.reason.rule.value)}` : '' })}</p>
                {previewing.answer.text && (
                  <div dir={previewing.answer.language === 'ar' ? 'rtl' : 'ltr'} lang={previewing.answer.language ?? undefined}>
                    <strong>{previewing.answer.text.title}</strong>
                    <p className="personal-muted">{previewing.answer.text.text}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>
      )}

      {editing && draft && (
        <Card title={editing.id ? t('personal.blocks.editTitle') : t('personal.blocks.new')} titleAs="h2">
          <div className="personal-form">
            <div className="personal-row">
              {!editing.id && <SelectField label={t('personal.col.brand')} value={draft.brandId} onChange={(event) => set({ brandId: event.target.value })} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} error={errors.brandId} />}
              <TextField label={t('personal.col.name')} value={draft.name} maxLength={120} onChange={(event) => set({ name: event.target.value })} error={errors.name} />
              {!editing.id && <TextField label={t('personal.field.key')} help={t('personal.field.keyHint')} value={draft.key} maxLength={30} onChange={(event) => set({ key: event.target.value.toLowerCase() })} error={errors.key} />}
              <TextField type="number" min={5} max={50} label={t('personal.field.control')} help={t('personal.field.controlHint')} value={draft.controlPct} onChange={(event) => set({ controlPct: event.target.value })} error={errors.controlPct} />
            </div>
            {draft.variants.map((variant, index) => {
              const last = index === draft.variants.length - 1;
              const values = props.options.ruleValues[variant.kind];
              return (
                <section key={index} className="personal-version" aria-label={t('personal.version.title', { n: index + 1 })}>
                  <h3>{last ? t('personal.version.default') : t('personal.version.title', { n: index + 1 })}</h3>
                  <div className="personal-row">
                    <TextField label={t('personal.version.name')} value={variant.name} maxLength={80} onChange={(event) => setVariant(index, { name: event.target.value })} error={errors[`variants.${index}.name`]} />
                    {!last && (
                      <SelectField label={t('personal.version.rule')} value={variant.kind} onChange={(event) => setVariant(index, { kind: event.target.value as RuleKind, value: '' })} options={ruleKinds.map((kind) => ({ value: kind, label: t(`personal.rule.${keyPart(kind)}` as MessageKey) }))} error={errors[`variants.${index}.rule.kind`]} />
                    )}
                    {!last && variant.kind === 'segment' && (
                      <SelectField label={t('personal.version.value')} value={variant.value} onChange={(event) => setVariant(index, { value: event.target.value })} options={[{ value: '', label: t('personal.choose') }, ...props.options.audiences.map((item) => ({ value: item.id, label: item.name }))]} error={errors[`variants.${index}.rule.value`]} />
                    )}
                    {!last && variant.kind === 'affinity' && <TextField label={t('personal.version.product')} value={variant.value} maxLength={120} onChange={(event) => setVariant(index, { value: event.target.value })} error={errors[`variants.${index}.rule.value`]} />}
                    {!last && values && (
                      <SelectField label={t('personal.version.value')} value={variant.value} onChange={(event) => setVariant(index, { value: event.target.value })} options={[{ value: '', label: t('personal.choose') }, ...values.map((value) => ({ value, label: t(`personal.value.${keyPart(variant.kind)}.${value}` as MessageKey) }))]} error={errors[`variants.${index}.rule.value`]} />
                    )}
                  </div>
                  <TextFields content={variant.content} field={`variants.${index}.content`} errors={errors} onChange={(language, field, value) => setText(index, language, field, value)} />
                  {!last && (
                    <div className="personal-actions">
                      <Button size="sm" variant="tertiary" onClick={() => set({ variants: draft.variants.filter((_, at) => at !== index) })}>
                        {t('personal.version.remove')}
                      </Button>
                    </div>
                  )}
                </section>
              );
            })}
            {errors.variants && <p role="alert">{errors.variants}</p>}
            <div className="personal-actions">
              {draft.variants.length < 12 && (
                <Button variant="outline" icon="add" onClick={() => set({ variants: [...draft.variants.slice(0, -1), newVariant('clv_band'), draft.variants.at(-1)!] })}>
                  {t('personal.version.add')}
                </Button>
              )}
              <Button variant="tertiary" onClick={() => setEditing(null)}>
                {t('personal.cancel')}
              </Button>
              <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>
                {t('personal.save')}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

export type { Variant };
