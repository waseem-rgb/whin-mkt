'use client';

import { Button, buttonClass, Card, CheckboxField, Chip, Icon, IconButton, type IconName, PageHeader, SegmentedControl, SelectField, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { AssetGrid, AssetTile, ColourField } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ContentNav } from '@/components/content/content-nav';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { type Asset, type AssetList, fileUrl, LANGS, type Lang } from '@/lib/content';
import {
  type Align,
  applyMarkup,
  type Block,
  BLOCK_ICONS,
  BLOCK_WORDS,
  blockKey,
  blockPaths,
  blockSummary,
  type ColumnsBlock,
  COLUMN_BLOCK_TYPES,
  countBlocks,
  CURRENCIES,
  directionOf,
  documentFromText,
  type EmailDocument,
  findBlock,
  type InnerBlock,
  type InnerType,
  insertAt,
  LINK_VARIABLES,
  MAX_BLOCKS,
  moveTo,
  NETWORK_NAMES,
  newBlock,
  PALETTE,
  removeBlock,
  SOCIAL_NETWORKS,
  type SocialNetwork,
  starterDocument,
  updateBlock,
  withFooterLast,
} from '@/lib/email-builder';
import { CATEGORIES, type Category, type Preview, STATUS_TONES, statusKey, type TemplateDetail, VARIABLES, variableKey } from '@/lib/templates';
import { EmailFrame } from './email-frame';
import { TemplateChecks } from './template-preview';

export type BuilderTarget = { brandId: string; brandName: string; language: Lang; category: Category; name: string };

const DRAG_TYPE = 'text/x-whin-block';
const ALIGNS: Align[] = ['start', 'center', 'end'];

type Problems = Map<string, Record<string, string>>;
type BlockPatch = Partial<Block>;

/**
 * M06-02: the email builder. A block palette (click, or drag onto the canvas), the canvas (drag or
 * the up/down buttons to reorder; the footer is always last and cannot be removed), the selected
 * block's settings, and a preview rendered by the API in a sandboxed frame — desktop or phone
 * width, light or dark. Arabic edits right to left. Saving keeps every template rule (M05): a new
 * Draft version, the approved one stays in use, checks, audit, permissions.
 */
export function EmailBuilder(props: { template: TemplateDetail | null; target?: BuilderTarget; canEditContent: boolean; canTestSend?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const template = props.template;
  const brandId = template?.brand.id ?? props.target!.brandId;
  const brandName = template?.brand.name ?? props.target!.brandName;
  const editable = template ? template.can.edit : props.canEditContent;
  const [language, setLanguage] = useState<Lang>((template?.language ?? props.target!.language) as Lang);
  const [category, setCategory] = useState<Category>((template?.category ?? props.target!.category) as Category);
  const [name, setName] = useState(template?.name ?? props.target?.name ?? '');
  const initialBody = template?.latest.body as { subject?: string; preheader?: string; body?: string; blocks?: EmailDocument } | undefined;
  const [subject, setSubject] = useState(initialBody?.subject ?? '');
  const [preheader, setPreheader] = useState(initialBody?.preheader ?? '');
  const [doc, setDoc] = useState<EmailDocument>(() =>
    initialBody?.blocks ? { ...initialBody.blocks, blocks: withFooterLast(initialBody.blocks.blocks) } : initialBody ? documentFromText(initialBody.body ?? '') : starterDocument(BLOCK_WORDS[language]),
  );
  const [history, setHistory] = useState<EmailDocument[]>([]);
  const [selected, setSelected] = useState<string | null>(doc.blocks[0]?.id ?? null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [scheme, setScheme] = useState<'light' | 'dark'>('light');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [assets, setAssets] = useState<Asset[] | null>(null);

  const snapshot = (value: { name: string; subject: string; preheader: string; doc: EmailDocument }) => JSON.stringify(value);
  const [saved] = useState(() => (template ? snapshot({ name, subject, preheader, doc }) : ''));
  const dirty = !template || snapshot({ name, subject, preheader, doc }) !== saved;
  const direction = directionOf(language);
  const content = doc.blocks.filter((block) => block.type !== 'footer');
  const footer = doc.blocks.find((block) => block.type === 'footer')!;
  const full = countBlocks(doc) >= MAX_BLOCKS;

  function change(next: EmailDocument) {
    setHistory((current) => [...current.slice(-29), doc]);
    setDoc(next);
  }

  function undo() {
    const previous = history.at(-1);
    if (!previous) return;
    setHistory((current) => current.slice(0, -1));
    setDoc(previous);
  }

  // The preview and the checks: the API renders what is on the canvas (nothing is saved).
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      void api<Preview>('/v1/templates/preview', { method: 'POST', body: { brandId, channel: 'email', language, category, body: { subject, preheader, blocks: doc }, scheme } }).then((result) => {
        if (live && result.ok) setPreview(result.data);
      });
    }, 450);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [doc, subject, preheader, brandId, language, category, scheme]);

  // The brand's pictures (and company-wide ones) for image and product blocks.
  useEffect(() => {
    if (!editable) return;
    void api<AssetList>('/v1/assets?type=image').then((result) => {
      if (result.ok) setAssets(result.data.items.filter((asset) => asset.brandId === brandId || asset.brandId === null));
    });
  }, [brandId, editable]);

  /** Problems from the API, by block, then by setting ("alt", "url"…). */
  const problems: Problems = useMemo(() => {
    const out: Problems = new Map();
    const list = [...(preview?.problems ?? []).map((item) => ({ field: item.field, message: item.message })), ...Object.entries(errors).map(([field, message]) => ({ field, message }))];
    const paths = [...blockPaths(doc).entries()].sort((a, b) => b[1].length - a[1].length);
    for (const item of list) {
      const owner = paths.find(([, path]) => item.field === path || item.field.startsWith(`${path}.`));
      if (!owner) continue;
      const rest = item.field.slice(owner[1].length + 1) || 'block';
      out.set(owner[0], { ...(out.get(owner[0]) ?? {}), [rest]: item.message });
    }
    return out;
  }, [preview, errors, doc]);

  function add(type: (typeof PALETTE)[number], index?: number) {
    if (!editable || full) return;
    const block = newBlock(type, BLOCK_WORDS[language]);
    const selectedIndex = content.findIndex((item) => item.id === selected);
    const at = index ?? (selectedIndex === -1 ? content.length : selectedIndex + 1);
    change(insertAt(doc, block, at));
    setSelected(block.id);
  }

  function move(id: string, by: number) {
    const index = content.findIndex((item) => item.id === id);
    if (index === -1) return;
    const target = index + by;
    if (target < 0 || target >= content.length) return;
    change(moveTo(doc, id, by > 0 ? target + 1 : target));
  }

  function remove(id: string) {
    change(removeBlock(doc, id));
    if (selected === id) setSelected(null);
  }

  function update(id: string, patch: Partial<Block> | ((block: Block) => Block)) {
    change(updateBlock(doc, id, (block) => (typeof patch === 'function' ? patch(block) : ({ ...block, ...patch } as Block))));
  }

  // Native drag and drop: from the palette (a new block) or a card (moving it).
  function onDragStart(event: DragEvent, value: string) {
    event.dataTransfer.setData(DRAG_TYPE, value);
    event.dataTransfer.effectAllowed = value.startsWith('new:') ? 'copy' : 'move';
  }
  function onDragOver(event: DragEvent, index: number) {
    if (!editable || !event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.preventDefault();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    setDropAt(event.clientY > box.top + box.height / 2 ? index + 1 : index);
  }
  function onDrop(event: DragEvent) {
    event.preventDefault();
    const value = event.dataTransfer.getData(DRAG_TYPE);
    const at = dropAt ?? content.length;
    setDropAt(null);
    if (value.startsWith('new:')) add(value.slice(4) as (typeof PALETTE)[number], at);
    else if (value.startsWith('move:')) change(moveTo(doc, value.slice(5), at));
  }

  async function save() {
    setBusy(true);
    setProblem(null);
    const body = { subject, preheader, blocks: doc };
    const result = template
      ? await api<TemplateDetail>(`/v1/templates/${template.id}`, { method: 'PUT', body: { name, body } })
      : await api<TemplateDetail>('/v1/templates', { method: 'POST', body: { brandId, name, channel: 'email', language, category, body } });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      setProblem(result.problem.message);
      return;
    }
    setErrors({});
    toast.show({ tone: 'success', message: template && result.data.version > template.version ? t('templates.savedVersion', { version: result.data.version }) : t('emailBuilder.saved') });
    if (!template) router.push(`/content/templates/${result.data.id}/builder`);
    else router.refresh();
  }

  const selectedBlock = findBlock(doc, selected);
  const title = template ? template.name : t('emailBuilder.newTitle');
  const brandColours = preview?.brand.colours;

  return (
    <>
      <PageHeader
        linkAs={Link}
        breadcrumbs={[{ label: t('templates.title'), href: '/content/templates' }, ...(template ? [{ label: template.name, href: `/content/templates/${template.id}` }] : []), { label: t('emailBuilder.title') }]}
        title={title}
        subtitle={t('emailBuilder.subtitle', { brand: brandName })}
        actions={
          <>
            {editable && (
              <Button variant="tertiary" icon="undo" disabled={!history.length} onClick={undo}>
                {t('emailBuilder.undo')}
              </Button>
            )}
            {template && props.canTestSend && <TestToMe templateId={template.id} version={template.version} dirty={dirty} />}
            {template && (
              <Link className={buttonClass('tertiary')} href={`/content/templates/${template.id}`}>
                {t('emailBuilder.templatePage')}
              </Link>
            )}
            {editable && (
              <Button variant="primary" icon="save" loading={busy} disabled={!dirty || !name.trim()} onClick={() => void save()}>
                {t('emailBuilder.saveTemplate')}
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
      <div className="tpl-status">
        {template ? (
          <StatusChip tone={STATUS_TONES[template.status]}>{t(statusKey(template.status))}</StatusChip>
        ) : (
          <StatusChip tone="neutral">{t('emailBuilder.notSaved')}</StatusChip>
        )}
        {template && template.approvedVersion !== null && editable && <span className="content-muted">{t('emailBuilder.approvedStays', { version: template.approvedVersion })}</span>}
        {template?.status === 'awaiting_approval' && <span className="content-muted">{t('templates.waitingNote')}</span>}
        {!editable && <Chip icon="lock">{t('emailBuilder.readOnly')}</Chip>}
        {dirty && template && editable && <span className="content-muted">{t('emailBuilder.unsaved')}</span>}
      </div>

      <Card title={t('emailBuilder.details')} icon="mail">
        <div className="eb-details">
          <TextField label={t('templates.field.name')} required dir="auto" value={name} readOnly={!editable} maxLength={120} error={errors.name} onChange={(event) => setName(event.target.value)} />
          {!template && (
            <>
              <SelectField label={t('templates.field.language')} value={language} options={LANGS.map((value) => ({ value, label: t(`content.lang.${value}` as MessageKey) }))} onChange={(event) => setLanguage(event.target.value as Lang)} />
              <SelectField label={t('templates.field.category')} value={category} options={CATEGORIES.map((value) => ({ value, label: t(`templates.category.${value}` as MessageKey) }))} onChange={(event) => setCategory(event.target.value as Category)} />
            </>
          )}
          <div dir={direction} lang={language} className="eb-details-text">
            <TextField label={t('templates.field.subject')} required value={subject} readOnly={!editable} maxLength={150} error={errors['body.subject']} help={t('templates.counter', { n: [...subject].length, max: 150 })} onChange={(event) => setSubject(event.target.value)} />
            <TextField label={t('templates.field.preheader')} value={preheader} readOnly={!editable} maxLength={150} help={t('emailBuilder.preheaderHelp')} onChange={(event) => setPreheader(event.target.value)} />
          </div>
        </div>
      </Card>

      <div className="eb-layout">
        {editable && (
          <Card title={t('emailBuilder.palette')} icon="add" className="eb-palette-card">
            <p className="content-muted">{t('emailBuilder.paletteHelp')}</p>
            <ul className="eb-palette" aria-label={t('emailBuilder.palette')}>
              {PALETTE.map((type) => (
                <li key={type}>
                  <button type="button" className="eb-palette-item" draggable={!full} disabled={full} onDragStart={(event) => onDragStart(event, `new:${type}`)} onClick={() => add(type)}>
                    <Icon name={BLOCK_ICONS[type] as IconName} />
                    <span>{t(blockKey(type))}</span>
                  </button>
                </li>
              ))}
            </ul>
            {full && <p className="content-muted">{t('emailBuilder.full', { max: MAX_BLOCKS })}</p>}
          </Card>
        )}

        <Card title={t('emailBuilder.canvas')} icon="edit" className="eb-canvas-card">
          <p className="content-muted">{t(editable ? 'emailBuilder.canvasHelp' : 'emailBuilder.canvasReadOnly')}</p>
          <ol className="eb-canvas" dir={direction} lang={language} aria-label={t('emailBuilder.canvas')} onDragLeave={() => setDropAt(null)} onDrop={onDrop}>
            {content.map((block, index) => (
              <li key={block.id} className={`eb-item${dropAt === index ? ' is-drop-before' : ''}`} onDragOver={(event) => onDragOver(event, index)}>
                <BlockCard
                  block={block}
                  language={language}
                  selected={selected === block.id}
                  problems={problems}
                  editable={editable}
                  first={index === 0}
                  last={index === content.length - 1}
                  selectedId={selected}
                  onSelect={setSelected}
                  onDragStart={(event) => onDragStart(event, `move:${block.id}`)}
                  onMove={(by) => move(block.id, by)}
                  onRemove={() => remove(block.id)}
                  onColumns={(next) => update(block.id, () => next)}
                />
              </li>
            ))}
            {editable && (
              <li className={`eb-drop-end${dropAt === content.length ? ' is-active' : ''}`} onDragOver={(event) => onDragOver(event, content.length)}>
                {t('emailBuilder.dropHere')}
              </li>
            )}
            <li key={footer.id} className="eb-item">
              <button type="button" className={`eb-card is-footer${selected === footer.id ? ' is-selected' : ''}`} aria-pressed={selected === footer.id} onClick={() => setSelected(footer.id)}>
                <Icon name="building" />
                <span className="eb-card-type">{t('emailBuilder.block.footer')}</span>
                <span className="eb-card-summary">{t('emailBuilder.footerSummary')}</span>
                <Chip icon="lock">{t('emailBuilder.alwaysIncluded')}</Chip>
              </button>
            </li>
          </ol>
        </Card>

        <Card title={selectedBlock ? t('emailBuilder.settingsOf', { block: t(blockKey(selectedBlock.type)) }) : t('emailBuilder.settings')} icon="settings" className="eb-settings-card">
          {selectedBlock ? (
            <div dir={direction} lang={language}>
              <BlockSettings
                key={selectedBlock.id}
                block={selectedBlock}
                readOnly={!editable}
                language={language}
                problems={problems.get(selectedBlock.id) ?? {}}
                assets={assets}
                brandColours={brandColours ?? null}
                onChange={(patch) => update(selectedBlock.id, patch)}
              />
            </div>
          ) : (
            <p className="content-muted">{t('emailBuilder.pickBlock')}</p>
          )}
        </Card>
      </div>

      <div className="eb-bottom">
        <Card
          title={t('emailBuilder.preview')}
          icon="view"
          className="eb-preview-card"
          actions={
            <div className="eb-toggles">
              <SegmentedControl
                label={t('emailBuilder.device')}
                value={device}
                options={[
                  { value: 'desktop', label: t('emailBuilder.desktop') },
                  { value: 'mobile', label: t('emailBuilder.mobile'), icon: 'phone' },
                ]}
                onChange={setDevice}
              />
              <SegmentedControl
                label={t('emailBuilder.scheme')}
                value={scheme}
                options={[
                  { value: 'light', label: t('emailBuilder.light') },
                  { value: 'dark', label: t('emailBuilder.dark') },
                ]}
                onChange={setScheme}
              />
            </div>
          }
        >
          <p className="content-muted">{t('emailBuilder.previewHelp', { language: t(`content.lang.${language}` as MessageKey) })}</p>
          {preview?.html ? (
            <div className={`eb-device is-${device}`}>
              <EmailFrame html={preview.html} title={t('emailBuilder.previewFrame', { device: t(device === 'mobile' ? 'emailBuilder.mobile' : 'emailBuilder.desktop'), scheme: t(scheme === 'dark' ? 'emailBuilder.dark' : 'emailBuilder.light') })} width={device === 'mobile' ? 375 : 'full'} />
            </div>
          ) : (
            <p className="content-muted">{t('templates.loading')}</p>
          )}
        </Card>
        <div className="eb-side">
          <Card title={t('templates.check.title')} icon="security">
            {preview ? <TemplateChecks channel="email" preview={preview} /> : null}
          </Card>
          {preview?.text && (
            <Card title={t('emailBuilder.plainText')} icon="text">
              <p className="content-muted">{t('emailBuilder.plainTextHelp')}</p>
              <pre className="eb-plain" dir={direction} lang={language}>
                {preview.text}
              </pre>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

/** One block on the canvas: select it, drag it, move it up or down, remove it; columns show their blocks. */
function BlockCard(props: {
  block: Block;
  language: Lang;
  selected: boolean;
  selectedId: string | null;
  problems: Problems;
  editable: boolean;
  first: boolean;
  last: boolean;
  onSelect: (id: string) => void;
  onDragStart: (event: DragEvent) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
  onColumns: (next: ColumnsBlock) => void;
}) {
  const { t } = useI18n();
  const { block } = props;
  const name = t(blockKey(block.type));
  const hasProblem = props.problems.has(block.id) || (block.type === 'columns' && block.columns.some((column) => column.blocks.some((child) => props.problems.has(child.id))));
  return (
    <div className={`eb-card${props.selected ? ' is-selected' : ''}${hasProblem ? ' has-problem' : ''}`} draggable={props.editable} onDragStart={props.onDragStart}>
      <div className="eb-card-head">
        {props.editable && <Icon name="drag" className="eb-drag" />}
        <button type="button" className="eb-card-main" aria-pressed={props.selected} onClick={() => props.onSelect(block.id)}>
          <Icon name={BLOCK_ICONS[block.type] as IconName} />
          <span className="eb-card-type">{name}</span>
          <span className="eb-card-summary">
            <bdi>{blockSummary(block)}</bdi>
          </span>
        </button>
        {hasProblem && <StatusChip tone="error">{t('emailBuilder.fix')}</StatusChip>}
        {props.editable && (
          <span className="eb-card-actions">
            <IconButton icon="up" size="sm" label={t('emailBuilder.moveUp', { block: name })} disabled={props.first} onClick={() => props.onMove(-1)} />
            <IconButton icon="down" size="sm" label={t('emailBuilder.moveDown', { block: name })} disabled={props.last} onClick={() => props.onMove(1)} />
            <IconButton icon="delete" size="sm" label={t('emailBuilder.remove', { block: name })} onClick={props.onRemove} />
          </span>
        )}
      </div>
      {block.type === 'columns' && <ColumnsCanvas block={block} language={props.language} editable={props.editable} selectedId={props.selectedId} problems={props.problems} onSelect={props.onSelect} onChange={props.onColumns} />}
    </div>
  );
}

/** The blocks inside a columns block: select, move up or down inside the column, remove, add. */
function ColumnsCanvas(props: { block: ColumnsBlock; language: Lang; editable: boolean; selectedId: string | null; problems: Problems; onSelect: (id: string) => void; onChange: (next: ColumnsBlock) => void }) {
  const { t } = useI18n();
  const { block } = props;
  const [adding, setAdding] = useState<InnerType>('text');
  const setColumn = (index: number, blocks: InnerBlock[]) => props.onChange({ ...block, columns: block.columns.map((column, i) => (i === index ? { blocks } : column)) });
  return (
    <div className={`eb-columns is-${block.columns.length}`}>
      {block.columns.map((column, c) => (
        <div key={c} className="eb-column" aria-label={t('emailBuilder.columnN', { n: c + 1 })} role="group">
          <p className="eb-column-title">{t('emailBuilder.columnN', { n: c + 1 })}</p>
          <ul className="eb-column-list">
            {column.blocks.map((child, n) => {
              const childName = t(blockKey(child.type));
              return (
                <li key={child.id} className={`eb-mini${props.selectedId === child.id ? ' is-selected' : ''}${props.problems.has(child.id) ? ' has-problem' : ''}`}>
                  <button type="button" className="eb-card-main" aria-pressed={props.selectedId === child.id} onClick={() => props.onSelect(child.id)}>
                    <Icon name={BLOCK_ICONS[child.type] as IconName} />
                    <span className="eb-card-type">{childName}</span>
                    <span className="eb-card-summary">
                      <bdi>{blockSummary(child)}</bdi>
                    </span>
                  </button>
                  {props.editable && (
                    <span className="eb-card-actions">
                      <IconButton
                        icon="up"
                        size="sm"
                        label={t('emailBuilder.moveUp', { block: childName })}
                        disabled={n === 0}
                        onClick={() => {
                          const next = [...column.blocks];
                          [next[n - 1], next[n]] = [next[n]!, next[n - 1]!];
                          setColumn(c, next);
                        }}
                      />
                      <IconButton
                        icon="down"
                        size="sm"
                        label={t('emailBuilder.moveDown', { block: childName })}
                        disabled={n === column.blocks.length - 1}
                        onClick={() => {
                          const next = [...column.blocks];
                          [next[n + 1], next[n]] = [next[n]!, next[n + 1]!];
                          setColumn(c, next);
                        }}
                      />
                      <IconButton icon="delete" size="sm" label={t('emailBuilder.remove', { block: childName })} onClick={() => setColumn(c, column.blocks.filter((item) => item.id !== child.id))} />
                    </span>
                  )}
                </li>
              );
            })}
            {column.blocks.length === 0 && <li className="content-muted">{t('emailBuilder.columnEmpty')}</li>}
          </ul>
          {props.editable && (
            <div className="eb-column-add">
              <SelectField label={t('emailBuilder.addToColumn', { n: c + 1 })} value={adding} options={COLUMN_BLOCK_TYPES.map((type) => ({ value: type, label: t(blockKey(type)) }))} onChange={(event) => setAdding(event.target.value as InnerType)} />
              <Button size="sm" icon="add" onClick={() => setColumn(c, [...column.blocks, newBlock(adding, BLOCK_WORDS[props.language]) as InnerBlock])}>
                {t('emailBuilder.add')}
              </Button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** The settings of the selected block. */
function BlockSettings(props: {
  block: Block;
  readOnly: boolean;
  language: Lang;
  problems: Record<string, string>;
  assets: Asset[] | null;
  brandColours: { primary: string; buttonText: string } | null;
  onChange: (patch: Partial<Block> | ((block: Block) => Block)) => void;
}) {
  const { t } = useI18n();
  const { block, readOnly } = props;
  const err = (field: string) => props.problems[field] || undefined;
  const patch = (field: string, value: unknown) => props.onChange({ [field]: value } as BlockPatch);
  const alignField = (value: Align) => (
    <SelectField label={t('emailBuilder.align')} value={value} disabled={readOnly} options={ALIGNS.map((item) => ({ value: item, label: t(`emailBuilder.align.${item}` as MessageKey) }))} onChange={(event) => patch('align', event.target.value)} />
  );
  const linkField = (label: string, value: string, field: string, required: boolean) => <LinkInput label={label} value={value} required={required} readOnly={readOnly} error={err(field)} onChange={(next) => patch(field, next)} />;
  switch (block.type) {
    case 'text':
      return (
        <div className="content-form">
          <SelectField
            label={t('emailBuilder.textStyle')}
            value={block.style}
            disabled={readOnly}
            options={[
              { value: 'body', label: t('emailBuilder.textStyle.body') },
              { value: 'heading', label: t('emailBuilder.textStyle.heading') },
            ]}
            onChange={(event) => props.onChange({ style: event.target.value as 'body' | 'heading' })}
          />
          <TextEditor value={block.text} readOnly={readOnly} error={err('text')} onChange={(text) => props.onChange({ text })} />
          {alignField(block.align)}
        </div>
      );
    case 'image':
      return (
        <div className="content-form">
          <ImagePicker
            assetId={block.assetId}
            url={block.url}
            readOnly={readOnly}
            language={props.language}
            assets={props.assets}
            error={err('image') ?? err('url')}
            onChange={(source, alt) => props.onChange((current) => ({ ...(current as typeof block), assetId: source.assetId, url: source.url, alt: (current as typeof block).alt || alt }))}
          />
          <TextField label={t('emailBuilder.alt')} required help={t('emailBuilder.altHelp')} value={block.alt} readOnly={readOnly} maxLength={200} error={err('alt')} onChange={(event) => props.onChange({ alt: event.target.value })} />
          {linkField(t('emailBuilder.imageLink'), block.href, 'href', false)}
          <SelectField
            label={t('emailBuilder.size')}
            value={block.size}
            disabled={readOnly}
            options={[
              { value: 'full', label: t('emailBuilder.size.full') },
              { value: 'half', label: t('emailBuilder.size.half') },
            ]}
            onChange={(event) => props.onChange({ size: event.target.value as 'full' | 'half' })}
          />
          {alignField(block.align)}
        </div>
      );
    case 'button':
      return (
        <div className="content-form">
          <TextField label={t('emailBuilder.buttonLabel')} required value={block.label} readOnly={readOnly} maxLength={60} error={err('label')} onChange={(event) => props.onChange({ label: event.target.value })} />
          {linkField(t('emailBuilder.link'), block.url, 'url', true)}
          <ColourChoice label={t('emailBuilder.buttonColour')} value={block.colour} fallback={props.brandColours?.primary ?? '#1d4ed8'} readOnly={readOnly} error={err('colour')} onChange={(colour) => props.onChange({ colour })} />
          <ColourChoice label={t('emailBuilder.buttonTextColour')} value={block.textColour} fallback={props.brandColours?.buttonText ?? '#ffffff'} readOnly={readOnly} error={err('textColour')} onChange={(textColour) => props.onChange({ textColour })} />
          {alignField(block.align)}
        </div>
      );
    case 'product':
      return (
        <div className="content-form">
          <TextField label={t('emailBuilder.productName')} required value={block.name} readOnly={readOnly} maxLength={120} error={err('name')} onChange={(event) => props.onChange({ name: event.target.value })} />
          <ImagePicker
            assetId={block.assetId}
            url={block.imageUrl}
            readOnly={readOnly}
            language={props.language}
            assets={props.assets}
            error={err('image') ?? err('imageUrl')}
            onChange={(source, alt) => props.onChange((current) => ({ ...(current as typeof block), assetId: source.assetId, imageUrl: source.url, alt: (current as typeof block).alt || alt }))}
          />
          <TextField label={t('emailBuilder.alt')} required help={t('emailBuilder.altHelp')} value={block.alt} readOnly={readOnly} maxLength={200} error={err('alt')} onChange={(event) => props.onChange({ alt: event.target.value })} />
          <div className="eb-price">
            <TextField label={t('emailBuilder.price')} required dir="ltr" inputMode="decimal" help={t('emailBuilder.priceHelp')} value={block.price} readOnly={readOnly} maxLength={13} error={err('price')} onChange={(event) => props.onChange({ price: event.target.value })} />
            <SelectField label={t('emailBuilder.currency')} value={block.currency} disabled={readOnly} error={err('currency')} options={CURRENCIES.map((code) => ({ value: code, label: code }))} onChange={(event) => props.onChange({ currency: event.target.value })} />
          </div>
          {linkField(t('emailBuilder.link'), block.url, 'url', true)}
          <TextField label={t('emailBuilder.buttonLabel')} required value={block.buttonLabel} readOnly={readOnly} maxLength={60} error={err('buttonLabel')} onChange={(event) => props.onChange({ buttonLabel: event.target.value })} />
        </div>
      );
    case 'divider':
      return <p className="content-muted">{t('emailBuilder.dividerHelp')}</p>;
    case 'social':
      return (
        <div className="content-form">
          {err('links') && (
            <p className="tpl-error" role="alert">
              {err('links')}
            </p>
          )}
          {block.links.map((link, index) => (
            <div key={index} className="eb-social-row">
              <SelectField
                label={t('emailBuilder.network')}
                value={link.network}
                disabled={readOnly}
                error={err(`links.${index}.network`)}
                options={SOCIAL_NETWORKS.map((network) => ({ value: network, label: NETWORK_NAMES[network] }))}
                onChange={(event) => props.onChange({ links: block.links.map((item, i) => (i === index ? { ...item, network: event.target.value as SocialNetwork } : item)) })}
              />
              <TextField label={t('emailBuilder.profileLink')} dir="ltr" value={link.url} readOnly={readOnly} error={err(`links.${index}.url`)} onChange={(event) => props.onChange({ links: block.links.map((item, i) => (i === index ? { ...item, url: event.target.value } : item)) })} />
              {!readOnly && <IconButton icon="delete" label={t('emailBuilder.removeLink', { n: index + 1 })} onClick={() => props.onChange({ links: block.links.filter((_, i) => i !== index) })} />}
            </div>
          ))}
          {!readOnly && block.links.length < 8 && (
            <Button size="sm" icon="add" onClick={() => props.onChange({ links: [...block.links, { network: 'facebook', url: '' }] })}>
              {t('emailBuilder.addLink')}
            </Button>
          )}
          {alignField(block.align)}
        </div>
      );
    case 'columns':
      return (
        <div className="content-form">
          <SelectField
            label={t('emailBuilder.columnCount')}
            value={String(block.columns.length)}
            disabled={readOnly}
            options={[
              { value: '2', label: t('emailBuilder.columns.two') },
              { value: '3', label: t('emailBuilder.columns.three') },
            ]}
            onChange={(event) =>
              props.onChange((current) => {
                const columns = (current as ColumnsBlock).columns;
                // Two columns: the third column's blocks move into the second (nothing is lost).
                return { ...current, columns: event.target.value === '3' ? [...columns.slice(0, 3), ...(columns.length < 3 ? [{ blocks: [] }] : [])] : [columns[0]!, { blocks: [...columns[1]!.blocks, ...(columns[2]?.blocks ?? [])] }] } as ColumnsBlock;
              })
            }
          />
          <p className="content-muted">{t('emailBuilder.columnsHelp')}</p>
        </div>
      );
    case 'footer':
      return (
        <div className="content-form">
          <p className="content-muted">{t('emailBuilder.footerHelp')}</p>
          <CheckboxField label={t('emailBuilder.footerPreferences')} checked={block.preferences} disabled={readOnly} onChange={(event) => props.onChange({ preferences: event.target.checked })} />
          <Link href="/content/brand-kit">{t('emailBuilder.openBrandKit')}</Link>
        </div>
      );
  }
}

/** The text block's words with the markup buttons and the variables. */
function TextEditor(props: { value: string; readOnly: boolean; error?: string; onChange: (value: string) => void }) {
  const { t } = useI18n();
  const area = useRef<HTMLTextAreaElement | null>(null);
  function mark(kind: 'bold' | 'italic' | 'link' | 'bullets' | 'numbers') {
    const element = area.current;
    const start = element?.selectionStart ?? props.value.length;
    const end = element?.selectionEnd ?? props.value.length;
    const next = applyMarkup(props.value, start, end, kind, t('emailBuilder.markup.sample'));
    props.onChange(next.text);
    window.requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(next.start, next.end);
    });
  }
  function insert(variable: string) {
    const element = area.current;
    const start = element?.selectionStart ?? props.value.length;
    const end = element?.selectionEnd ?? props.value.length;
    const token = `{{${variable}}}`;
    props.onChange(props.value.slice(0, start) + token + props.value.slice(end));
    window.requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + token.length, start + token.length);
    });
  }
  const tools: { kind: 'bold' | 'italic' | 'link' | 'bullets' | 'numbers'; label: MessageKey }[] = [
    { kind: 'bold', label: 'emailBuilder.markup.bold' },
    { kind: 'italic', label: 'emailBuilder.markup.italic' },
    { kind: 'link', label: 'emailBuilder.markup.link' },
    { kind: 'bullets', label: 'emailBuilder.markup.bullets' },
    { kind: 'numbers', label: 'emailBuilder.markup.numbers' },
  ];
  return (
    <div className="eb-text-editor">
      {!props.readOnly && (
        <div className="eb-toolbar" role="toolbar" aria-label={t('emailBuilder.markup.toolbar')}>
          {tools.map((tool) => (
            <Button key={tool.kind} size="sm" variant="tertiary" onClick={() => mark(tool.kind)}>
              {t(tool.label)}
            </Button>
          ))}
        </div>
      )}
      <TextAreaField label={t('emailBuilder.text')} required rows={7} value={props.value} readOnly={props.readOnly} maxLength={5000} error={props.error} help={t('emailBuilder.markup.help')} {...({ ref: (element: HTMLTextAreaElement | null) => void (area.current = element) } as object)} onChange={(event) => props.onChange(event.target.value)} />
      {!props.readOnly && (
        <div className="content-chips" role="group" aria-label={t('templates.variables.title')}>
          {VARIABLES.map((variable) => (
            <Button key={variable} size="sm" variant="tertiary" onClick={() => insert(variable)} aria-label={t('templates.variables.insert', { name: t(variableKey(variable)) })}>
              <span dir="ltr">{`{{${variable}}}`}</span>
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A link: https, or one of the link variables (picked from a list). */
function LinkInput(props: { label: string; value: string; required: boolean; readOnly: boolean; error?: string; onChange: (value: string) => void }) {
  const { t } = useI18n();
  const variable = (LINK_VARIABLES as readonly string[]).find((name) => props.value === `{{${name}}}`) ?? '';
  const [mode, setMode] = useState<string>(variable || (props.value || props.required ? 'url' : 'none'));
  return (
    <div className="eb-link">
      <SelectField
        label={props.label}
        required={props.required}
        value={mode}
        disabled={props.readOnly}
        options={[...(!props.required ? [{ value: 'none', label: t('emailBuilder.link.none') }] : []), { value: 'url', label: t('emailBuilder.link.web') }, ...LINK_VARIABLES.map((name) => ({ value: name, label: t(variableKey(name)) }))]}
        onChange={(event) => {
          const next = event.target.value;
          setMode(next);
          props.onChange(next === 'url' || next === 'none' ? '' : `{{${next}}}`);
        }}
      />
      {mode === 'url' && <TextField label={t('emailBuilder.link.address')} dir="ltr" value={props.value} readOnly={props.readOnly} error={props.error} onChange={(event) => props.onChange(event.target.value)} />}
      {mode !== 'url' && props.error && (
        <p className="tpl-error" role="alert">
          {props.error}
        </p>
      )}
    </div>
  );
}

/** A picture from the brand's asset library, or a web address. */
function ImagePicker(props: { assetId: string | null; url: string | null; readOnly: boolean; language: Lang; assets: Asset[] | null; error?: string; onChange: (source: { assetId: string | null; url: string | null }, alt: string) => void }) {
  const { t } = useI18n();
  const [source, setSource] = useState<'library' | 'web'>(props.url !== null && !props.assetId ? 'web' : 'library');
  const chosen = props.assets?.find((asset) => asset.id === props.assetId);
  return (
    <div className="eb-image-picker">
      {!props.readOnly && (
        <SegmentedControl
          label={t('emailBuilder.imageSource')}
          value={source}
          options={[
            { value: 'library', label: t('emailBuilder.imageSource.library') },
            { value: 'web', label: t('emailBuilder.imageSource.web') },
          ]}
          onChange={setSource}
        />
      )}
      {props.error && (
        <p className="tpl-error" role="alert">
          {props.error}
        </p>
      )}
      {source === 'web' ? (
        <TextField label={t('emailBuilder.imageUrl')} dir="ltr" help={t('emailBuilder.imageUrlHelp')} value={props.url ?? ''} readOnly={props.readOnly} onChange={(event) => props.onChange({ assetId: null, url: event.target.value }, '')} />
      ) : props.readOnly ? (
        <p className="content-muted">{chosen ? chosen.name : t('emailBuilder.imageNone')}</p>
      ) : props.assets === null ? (
        <p className="content-muted">{t('templates.loading')}</p>
      ) : props.assets.length === 0 ? (
        <p className="content-muted">{t('emailBuilder.imageLibraryEmpty')}</p>
      ) : (
        <AssetGrid label={t('emailBuilder.imageSource.library')}>
          {props.assets.map((asset) => (
            <AssetTile key={asset.id} name={asset.name} thumbUrl={asset.thumbUrl ? fileUrl(asset.thumbUrl) : null} alt={asset.altText[props.language] ?? asset.altText.en ?? ''} selected={asset.id === props.assetId} onSelect={() => props.onChange({ assetId: asset.id, url: null }, asset.altText[props.language] ?? asset.altText.en ?? '')} />
          ))}
        </AssetGrid>
      )}
    </div>
  );
}

/** A colour, or the brand kit's (null). */
function ColourChoice(props: { label: string; value: string | null; fallback: string; readOnly: boolean; error?: string; onChange: (value: string | null) => void }) {
  const { t } = useI18n();
  return (
    <div className="eb-colour">
      <ColourField label={props.label} value={props.value ?? props.fallback} readOnly={props.readOnly} error={props.error} help={props.value ? undefined : t('emailBuilder.brandColour')} pickerLabel={t('emailBuilder.pickColour', { name: props.label })} onChange={(value) => props.onChange(value)} />
      {props.value && !props.readOnly && (
        <Button size="sm" variant="tertiary" icon="undo" onClick={() => props.onChange(null)}>
          {t('emailBuilder.useBrandColour')}
        </Button>
      )}
    </div>
  );
}

/** M06-03: "Send a test to me": the saved version, marked [TEST], to the signed-in person, through the send check. */
function TestToMe(props: { templateId: string; version: number; dirty: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    const result = await api<{ results: { sent: boolean; reasons: string[]; failure: string | null }[] }>('/v1/email/template-test', { method: 'POST', body: { templateId: props.templateId, version: props.version } });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    const sent = result.data.results.every((item) => item.sent);
    toast.show({ tone: sent ? 'success' : 'error', message: sent ? t('sends.builderTest.sent') : t('sends.builderTest.refused') });
  }
  return (
    <Button variant="tertiary" icon="mail" loading={busy} disabled={props.dirty} onClick={() => void send()} title={props.dirty ? t('sends.builderTest.saveFirst') : undefined}>
      {t('sends.builderTest.button')}
    </Button>
  );
}
