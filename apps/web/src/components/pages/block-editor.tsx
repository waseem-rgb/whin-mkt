'use client';

import { Button, IconButton, SegmentedControl, SelectField, TextAreaField, TextField } from '@whinora/whin-ui';
import { useEffect, useRef, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import {
  type Align,
  BLOCK_WORDS,
  type BlockType,
  blockIds,
  COLUMN_BLOCK_TYPES,
  type ColumnBlock,
  directionOf,
  fromLocalInput,
  type ImageChoice,
  newBlock,
  newBlockId,
  type PageBlock,
  type PageLanguage,
  toLocalInput,
} from '@/lib/pages';

export type FormChoice = { id: string; name: string };

type EditorProps = {
  blocks: PageBlock[];
  onChange: (blocks: PageBlock[]) => void;
  types: readonly BlockType[];
  language: PageLanguage;
  readOnly: boolean;
  forms: FormChoice[];
  images: ImageChoice[];
  /** Problems from the API by field ("blocks.2.url" → message). */
  problems: Record<string, string>;
  /** Field prefix of the problems ("document." or "definition.variants.a."). */
  prefix: string;
};

/**
 * The block list of a landing page or pop-up variant (M08-02 / M08-03): add, change, move and remove
 * blocks. Texts are typed in the page's language (Arabic right to left); links must be https:// or
 * "#<block id>"; pictures come from the content library; the footer is added by the page itself.
 */
export function BlockEditor(props: EditorProps) {
  const { t } = useI18n();
  const words = BLOCK_WORDS[props.language];
  const dir = directionOf(props.language);
  const footer = props.blocks.find((block) => block.type === 'footer');
  const editable = props.blocks.filter((block) => block.type !== 'footer');
  const emit = (next: PageBlock[]) => props.onChange(footer ? [...next, footer] : next);
  const update = (index: number, block: PageBlock) => emit(editable.map((item, at) => (at === index ? block : item)));
  const move = (index: number, by: number) => {
    const next = [...editable];
    const [block] = next.splice(index, 1);
    next.splice(index + by, 0, block!);
    emit(next);
  };
  const add = (type: BlockType) => emit([...editable, newBlock(type, newBlockId(type, blockIds(props.blocks)), words)]);
  const problemOf = (index: number, field?: string) => {
    const at = props.blocks.indexOf(editable[index]!);
    return props.problems[`${props.prefix}blocks.${at}${field ? `.${field}` : ''}`];
  };

  return (
    <div className="pages-blocks">
      {editable.length === 0 && <p className="muted">{t('pages.blocks.empty')}</p>}
      <ol className="pages-block-list">
        {editable.map((block, index) => (
          <li key={block.id} className="pages-block" id={`edit-${block.id}`}>
            <div className="pages-block-head">
              <strong>{t(`pages.block.${block.type}` as MessageKey)}</strong>
              <span className="muted">
                <bdi dir="ltr">#{block.id}</bdi>
              </span>
              {!props.readOnly && (
                <span className="pages-block-tools">
                  <IconButton icon="up" label={t('pages.blocks.moveUp')} disabled={index === 0} onClick={() => move(index, -1)} />
                  <IconButton icon="down" label={t('pages.blocks.moveDown')} disabled={index === editable.length - 1} onClick={() => move(index, 1)} />
                  <IconButton icon="delete" label={t('pages.blocks.remove')} onClick={() => emit(editable.filter((_, at) => at !== index))} />
                </span>
              )}
            </div>
            {problemOf(index) && <p className="pages-error">{problemOf(index)}</p>}
            <div className="pages-block-body" dir={dir} lang={props.language}>
              <BlockFields block={block} onChange={(next) => update(index, next)} readOnly={props.readOnly} forms={props.forms} images={props.images} error={(field) => problemOf(index, field)} words={words} />
            </div>
          </li>
        ))}
      </ol>
      {footer && <p className="muted pages-footer-note">{t('pages.blocks.footerNote')}</p>}
      {!props.readOnly && (
        <div className="pages-inline" role="group" aria-label={t('pages.blocks.add')}>
          {props.types.map((type) => (
            <Button key={type} size="sm" icon="add" onClick={() => add(type)}>
              {t(`pages.block.${type}` as MessageKey)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

type FieldsProps = {
  block: PageBlock;
  onChange: (block: PageBlock) => void;
  readOnly: boolean;
  forms: FormChoice[];
  images: ImageChoice[];
  error: (field: string) => string | undefined;
  words: { heading: string; text: string; button: string };
};

function AlignField(props: { value: Align; onChange: (value: Align) => void; readOnly: boolean }) {
  const { t } = useI18n();
  return (
    <SegmentedControl
      label={t('pages.field.align')}
      value={props.value}
      options={(['start', 'center', 'end'] as const).map((value) => ({ value, label: t(`pages.align.${value}` as MessageKey) }))}
      onChange={(value) => !props.readOnly && props.onChange(value)}
    />
  );
}

function ImageField(props: { value: string | null; onChange: (value: string | null) => void; readOnly: boolean; images: ImageChoice[]; error?: string; label?: string }) {
  const { t } = useI18n();
  return (
    <SelectField
      label={props.label ?? t('pages.field.image')}
      help={props.images.length === 0 ? t('pages.field.noImages') : undefined}
      value={props.value ?? ''}
      error={props.error}
      disabled={props.readOnly}
      options={[{ value: '', label: t('pages.field.noImage') }, ...props.images.map((image) => ({ value: image.id, label: image.name }))]}
      onChange={(event) => props.onChange(event.target.value || null)}
    />
  );
}

function LinkField(props: { label: string; value: string; onChange: (value: string) => void; readOnly: boolean; error?: string }) {
  const { t } = useI18n();
  return <TextField label={props.label} help={t('pages.field.linkHelp')} dir="ltr" value={props.value} readOnly={props.readOnly} error={props.error} onChange={(event) => props.onChange(event.target.value)} />;
}

/** The fields of one block. */
function BlockFields(props: FieldsProps) {
  const { t } = useI18n();
  const { block, readOnly } = props;
  const set = <B extends PageBlock>(patch: Partial<B>) => props.onChange({ ...block, ...patch } as PageBlock);
  const markupHelp = t('pages.field.markupHelp');
  switch (block.type) {
    case 'hero':
      return (
        <div className="pages-fields">
          <TextField label={t('pages.field.heading')} required value={block.heading} readOnly={readOnly} error={props.error('heading')} onChange={(event) => set({ heading: event.target.value })} />
          <TextAreaField label={t('pages.field.text')} help={markupHelp} rows={3} value={block.text} readOnly={readOnly} error={props.error('text')} onChange={(event) => set({ text: event.target.value })} />
          <div className="pages-grid">
            <TextField label={t('pages.field.buttonLabel')} value={block.buttonLabel} readOnly={readOnly} error={props.error('buttonLabel')} onChange={(event) => set({ buttonLabel: event.target.value })} />
            <LinkField label={t('pages.field.buttonUrl')} value={block.buttonUrl} readOnly={readOnly} error={props.error('buttonUrl')} onChange={(value) => set({ buttonUrl: value })} />
          </div>
          <div className="pages-grid">
            <ImageField value={block.assetId} images={props.images} readOnly={readOnly} error={props.error('assetId')} onChange={(value) => set({ assetId: value })} />
            <TextField label={t('pages.field.alt')} value={block.alt} readOnly={readOnly} error={props.error('alt')} onChange={(event) => set({ alt: event.target.value })} />
          </div>
          <SegmentedControl
            label={t('pages.field.layout')}
            value={block.layout}
            options={[
              { value: 'centered', label: t('pages.layout.centered') },
              { value: 'split', label: t('pages.layout.split') },
            ]}
            onChange={(value) => !readOnly && set({ layout: value })}
          />
        </div>
      );
    case 'text':
      return (
        <div className="pages-fields">
          <SegmentedControl
            label={t('pages.field.style')}
            value={block.style}
            options={[
              { value: 'heading', label: t('pages.style.heading') },
              { value: 'body', label: t('pages.style.body') },
            ]}
            onChange={(value) => !readOnly && set({ style: value })}
          />
          <TextAreaField label={t('pages.field.text')} help={markupHelp} rows={block.style === 'heading' ? 2 : 4} value={block.text} readOnly={readOnly} error={props.error('text')} onChange={(event) => set({ text: event.target.value })} />
          <AlignField value={block.align} readOnly={readOnly} onChange={(value) => set({ align: value })} />
        </div>
      );
    case 'image':
      return (
        <div className="pages-fields">
          <div className="pages-grid">
            <ImageField value={block.assetId} images={props.images} readOnly={readOnly} error={props.error('assetId')} onChange={(value) => set({ assetId: value })} />
            <TextField label={t('pages.field.alt')} value={block.alt} readOnly={readOnly} error={props.error('alt')} onChange={(event) => set({ alt: event.target.value })} />
          </div>
          <LinkField label={t('pages.field.imageLink')} value={block.href} readOnly={readOnly} error={props.error('href')} onChange={(value) => set({ href: value })} />
          <SegmentedControl
            label={t('pages.field.size')}
            value={block.size}
            options={[
              { value: 'full', label: t('pages.size.full') },
              { value: 'half', label: t('pages.size.half') },
            ]}
            onChange={(value) => !readOnly && set({ size: value })}
          />
          <AlignField value={block.align} readOnly={readOnly} onChange={(value) => set({ align: value })} />
        </div>
      );
    case 'button':
      return (
        <div className="pages-fields">
          <div className="pages-grid">
            <TextField label={t('pages.field.buttonLabel')} required value={block.label} readOnly={readOnly} error={props.error('label')} onChange={(event) => set({ label: event.target.value })} />
            <LinkField label={t('pages.field.buttonUrl')} value={block.url} readOnly={readOnly} error={props.error('url')} onChange={(value) => set({ url: value })} />
          </div>
          <SegmentedControl
            label={t('pages.field.variant')}
            value={block.variant}
            options={[
              { value: 'primary', label: t('pages.variant.primary') },
              { value: 'secondary', label: t('pages.variant.secondary') },
            ]}
            onChange={(value) => !readOnly && set({ variant: value })}
          />
          <AlignField value={block.align} readOnly={readOnly} onChange={(value) => set({ align: value })} />
        </div>
      );
    case 'columns':
      return (
        <div className="pages-fields">
          <p className="muted">{t('pages.field.columnsHelp')}</p>
          <div className="pages-columns">
            {block.columns.map((column, columnIndex) => (
              <fieldset key={columnIndex} className="pages-column">
                <legend>{t('pages.field.column', { n: columnIndex + 1 })}</legend>
                {column.blocks.map((inner, innerIndex) => (
                  <div key={inner.id} className="pages-column-block">
                    <div className="pages-block-head">
                      <strong>{t(`pages.block.${inner.type}` as MessageKey)}</strong>
                      {!readOnly && (
                        <IconButton
                          icon="delete"
                          label={t('pages.blocks.remove')}
                          onClick={() => set({ columns: block.columns.map((item, at) => (at === columnIndex ? { blocks: item.blocks.filter((_, i) => i !== innerIndex) } : item)) })}
                        />
                      )}
                    </div>
                    <BlockFields
                      {...props}
                      block={inner}
                      error={(field) => props.error(`columns.${columnIndex}.blocks.${innerIndex}.${field}`)}
                      onChange={(next) => set({ columns: block.columns.map((item, at) => (at === columnIndex ? { blocks: item.blocks.map((b, i) => (i === innerIndex ? (next as ColumnBlock) : b)) } : item)) })}
                    />
                  </div>
                ))}
                {!readOnly && column.blocks.length < 4 && (
                  <div className="pages-inline">
                    {COLUMN_BLOCK_TYPES.map((type) => (
                      <Button
                        key={type}
                        size="sm"
                        icon="add"
                        onClick={() => {
                          const taken = block.columns.flatMap((item) => item.blocks.map((b) => b.id));
                          const added = newBlock(type, newBlockId(`${block.id}-${type}`, taken), props.words) as ColumnBlock;
                          set({ columns: block.columns.map((item, at) => (at === columnIndex ? { blocks: [...item.blocks, added] } : item)) });
                        }}
                      >
                        {t(`pages.block.${type}` as MessageKey)}
                      </Button>
                    ))}
                  </div>
                )}
              </fieldset>
            ))}
          </div>
          {!readOnly && (
            <div className="pages-inline">
              {block.columns.length < 3 && (
                <Button size="sm" icon="add" onClick={() => set({ columns: [...block.columns, { blocks: [] }] })}>
                  {t('pages.field.addColumn')}
                </Button>
              )}
              {block.columns.length > 2 && (
                <Button size="sm" icon="delete" onClick={() => set({ columns: block.columns.slice(0, -1) })}>
                  {t('pages.field.removeColumn')}
                </Button>
              )}
            </div>
          )}
        </div>
      );
    case 'form':
      return (
        <div className="pages-fields">
          <TextField label={t('pages.field.heading')} value={block.heading} readOnly={readOnly} error={props.error('heading')} onChange={(event) => set({ heading: event.target.value })} />
          <SelectField
            label={t('pages.field.form')}
            help={props.forms.length === 0 ? t('pages.list.noForms') : t('pages.field.formHelp')}
            required
            value={block.formId ?? ''}
            error={props.error('formId')}
            disabled={readOnly}
            options={[{ value: '', label: t('pages.list.noForm') }, ...props.forms.map((form) => ({ value: form.id, label: form.name }))]}
            onChange={(event) => set({ formId: event.target.value || null })}
          />
        </div>
      );
    case 'features':
    case 'faq': {
      const faq = block.type === 'faq';
      const items = faq ? block.items.map((item) => ({ a: item.question, b: item.answer })) : block.items.map((item) => ({ a: item.title, b: item.text }));
      const setItems = (next: { a: string; b: string }[]) => (faq ? set({ items: next.map((item) => ({ question: item.a, answer: item.b })) }) : set({ items: next.map((item) => ({ title: item.a, text: item.b })) }));
      return (
        <div className="pages-fields">
          <TextField label={t('pages.field.heading')} value={block.heading} readOnly={readOnly} error={props.error('heading')} onChange={(event) => set({ heading: event.target.value })} />
          <ol className="pages-items">
            {items.map((item, index) => (
              <li key={index} className="pages-item">
                <TextField label={faq ? t('pages.field.question') : t('pages.field.itemTitle')} value={item.a} readOnly={readOnly} error={props.error(`items.${index}.${faq ? 'question' : 'title'}`)} onChange={(event) => setItems(items.map((it, at) => (at === index ? { ...it, a: event.target.value } : it)))} />
                <TextAreaField label={faq ? t('pages.field.answer') : t('pages.field.text')} rows={2} value={item.b} readOnly={readOnly} error={props.error(`items.${index}.${faq ? 'answer' : 'text'}`)} onChange={(event) => setItems(items.map((it, at) => (at === index ? { ...it, b: event.target.value } : it)))} />
                {!readOnly && <IconButton icon="delete" label={t('pages.field.removeItem')} onClick={() => setItems(items.filter((_, at) => at !== index))} />}
              </li>
            ))}
          </ol>
          {!readOnly && items.length < (faq ? 20 : 12) && (
            <Button size="sm" icon="add" onClick={() => setItems([...items, { a: props.words.heading, b: props.words.text }])}>
              {t('pages.field.addItem')}
            </Button>
          )}
        </div>
      );
    }
    case 'testimonial':
      return (
        <div className="pages-fields">
          <TextAreaField label={t('pages.field.quote')} rows={3} required value={block.quote} readOnly={readOnly} error={props.error('quote')} onChange={(event) => set({ quote: event.target.value })} />
          <div className="pages-grid">
            <TextField label={t('pages.field.personName')} value={block.name} readOnly={readOnly} error={props.error('name')} onChange={(event) => set({ name: event.target.value })} />
            <TextField label={t('pages.field.personRole')} value={block.role} readOnly={readOnly} error={props.error('role')} onChange={(event) => set({ role: event.target.value })} />
          </div>
          <ImageField label={t('pages.field.photo')} value={block.assetId} images={props.images} readOnly={readOnly} error={props.error('assetId')} onChange={(value) => set({ assetId: value })} />
        </div>
      );
    case 'countdown':
      return (
        <div className="pages-fields">
          <TextField label={t('pages.field.heading')} value={block.heading} readOnly={readOnly} error={props.error('heading')} onChange={(event) => set({ heading: event.target.value })} />
          <TextField label={t('pages.field.endsAt')} help={t('pages.field.utcHelp')} type="datetime-local" dir="ltr" required value={toLocalInput(block.endsAt)} readOnly={readOnly} error={props.error('endsAt')} onChange={(event) => set({ endsAt: fromLocalInput(event.target.value) ?? '' })} />
          <TextField label={t('pages.field.endedText')} value={block.endedText} readOnly={readOnly} error={props.error('endedText')} onChange={(event) => set({ endedText: event.target.value })} />
        </div>
      );
    case 'video':
      return (
        <div className="pages-fields">
          <TextField label={t('pages.field.videoUrl')} help={t('pages.field.videoHelp')} dir="ltr" required value={block.url} readOnly={readOnly} error={props.error('url')} onChange={(event) => set({ url: event.target.value })} />
          <TextField label={t('pages.field.videoTitle')} required value={block.title} readOnly={readOnly} error={props.error('title')} onChange={(event) => set({ title: event.target.value })} />
        </div>
      );
    case 'footer':
      return null;
  }
}

/**
 * The page as the API rendered it, in a sandboxed frame (no scripts, no forms, links do nothing);
 * desktop or a 390px phone. "allow-same-origin" without "allow-scripts" lets it load this app's
 * pictures and measure its height.
 */
export function PageFrame(props: { html: string; title: string; width: 'desktop' | 'mobile' }) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState(640);
  const measure = () => {
    const next = frame.current?.contentDocument?.documentElement?.scrollHeight ?? 0;
    if (next > 0) setHeight(Math.min(Math.max(next, 240), 8000));
  };
  useEffect(() => {
    const timer = setTimeout(measure, 300);
    return () => clearTimeout(timer);
  }, [props.html, props.width]);
  return (
    <div className={`pages-frame-wrap pages-frame-${props.width}`}>
      <iframe ref={frame} className="pages-frame" title={props.title} sandbox="allow-same-origin" referrerPolicy="no-referrer" srcDoc={props.html} onLoad={measure} style={{ blockSize: `${height}px` }} />
    </div>
  );
}
