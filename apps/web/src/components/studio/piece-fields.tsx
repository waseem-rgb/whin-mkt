'use client';

import { Button, Fieldset, SelectField, TextAreaField, TextField } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { ctaKey, type PieceBody, type PieceKind } from '@/lib/studio';

type Text = { key: string; long?: boolean };
type ListSpec = { key: string; item: 'text' | 'section' | 'scene'; max: number };
const SPECS: Record<PieceKind, { texts: Text[]; list?: ListSpec; cta?: boolean; number?: string }> = {
  ad_copy: { texts: [{ key: 'primaryText', long: true }, { key: 'description' }], list: { key: 'headlines', item: 'text', max: 5 }, cta: true },
  blog_post: { texts: [{ key: 'title' }, { key: 'metaDescription', long: true }], list: { key: 'sections', item: 'section', max: 8 } },
  landing_page: { texts: [{ key: 'headline' }, { key: 'subheadline', long: true }, { key: 'ctaLabel' }, { key: 'seoTitle' }, { key: 'seoDescription', long: true }], list: { key: 'sections', item: 'section', max: 5 } },
  video_script: { texts: [{ key: 'title' }], number: 'durationSeconds', list: { key: 'scenes', item: 'scene', max: 12 } },
  product_description: { texts: [{ key: 'seoTitle' }, { key: 'short', long: true }, { key: 'long', long: true }], list: { key: 'bullets', item: 'text', max: 5 } },
};

const label = (key: string) => ('studio.field.' + key) as MessageKey;

/**
 * M23-01: the fields of a piece by kind (texts, the list of headlines / sections / scenes /
 * bullets, the call to action), written in the piece's own language and direction.
 */
export function PieceFields(props: { kind: PieceKind; body: PieceBody; onChange: (body: PieceBody) => void; language: string; direction: 'ltr' | 'rtl'; readOnly: boolean; callsToAction: string[]; errors: Record<string, string> }) {
  const { t } = useI18n();
  const body = props.body;
  // M23-02: a product description shows only the parts that were asked for.
  const parts = props.kind === 'product_description' && Array.isArray(body.parts) ? (body.parts as string[]) : null;
  const full = SPECS[props.kind];
  const spec = parts ? { ...full, texts: full.texts.filter((text) => parts.includes(text.key)), list: parts.includes('bullets') ? full.list : undefined } : full;
  const set = (key: string, value: unknown) => props.onChange({ ...body, [key]: value });
  const list = spec.list ? ((body[spec.list.key] as unknown[] | undefined) ?? []) : [];
  const setItem = (index: number, value: unknown) => set(spec.list!.key, list.map((item, at) => (at === index ? value : item)));
  const own = { lang: props.language, dir: props.direction, readOnly: props.readOnly };
  return (
    <div className="studio-form">
      {spec.texts.map((text) =>
        text.long ? (
          <TextAreaField key={text.key} label={t(label(text.key))} value={String(body[text.key] ?? '')} rows={3} error={props.errors[text.key]} onChange={(event) => set(text.key, event.target.value)} {...own} />
        ) : (
          <TextField key={text.key} label={t(label(text.key))} value={String(body[text.key] ?? '')} error={props.errors[text.key]} onChange={(event) => set(text.key, event.target.value)} {...own} />
        ),
      )}
      {spec.number && (
        <TextField label={t(label(spec.number))} inputMode="numeric" value={String(body[spec.number] ?? '')} onChange={(event) => set(spec.number!, Number(event.target.value.replace(/\D/g, '')) || 0)} readOnly={props.readOnly} />
      )}
      {spec.cta && (
        <SelectField label={t(label('cta'))} value={String(body.cta ?? '')} disabled={props.readOnly} onChange={(event) => set('cta', event.target.value)} options={props.callsToAction.map((value) => ({ value, label: t(ctaKey(value)) }))} />
      )}
      {spec.list && (
        <Fieldset legend={t(label(spec.list.key))} columns={1}>
          {list.map((item, index) => (
            <div key={index} className="studio-list-item">
              {spec.list!.item === 'section' ? (
                <>
                  <TextField label={t('studio.field.heading', { n: index + 1 })} value={String((item as { heading?: string }).heading ?? '')} onChange={(event) => setItem(index, { ...(item as object), heading: event.target.value })} {...own} />
                  <TextAreaField label={t('studio.field.text', { n: index + 1 })} rows={4} value={String((item as { text?: string }).text ?? '')} onChange={(event) => setItem(index, { ...(item as object), text: event.target.value })} {...own} />
                </>
              ) : spec.list!.item === 'scene' ? (
                <>
                  <TextAreaField label={t('studio.field.visual', { n: index + 1 })} rows={2} value={String((item as { visual?: string }).visual ?? '')} onChange={(event) => setItem(index, { ...(item as object), visual: event.target.value })} {...own} />
                  <TextAreaField label={t('studio.field.voiceover', { n: index + 1 })} rows={2} value={String((item as { voiceover?: string }).voiceover ?? '')} onChange={(event) => setItem(index, { ...(item as object), voiceover: event.target.value })} {...own} />
                  <TextField label={t('studio.field.onScreenText', { n: index + 1 })} value={String((item as { onScreenText?: string }).onScreenText ?? '')} onChange={(event) => setItem(index, { ...(item as object), onScreenText: event.target.value })} {...own} />
                  <TextField label={t('studio.field.seconds', { n: index + 1 })} inputMode="numeric" value={String((item as { seconds?: number }).seconds ?? '')} readOnly={props.readOnly} onChange={(event) => setItem(index, { ...(item as object), seconds: Number(event.target.value.replace(/\D/g, '')) || 0 })} />
                </>
              ) : (
                <TextField label={t('studio.field.item', { n: index + 1 })} value={String(item ?? '')} onChange={(event) => setItem(index, event.target.value)} {...own} />
              )}
              {!props.readOnly && (
                <Button variant="tertiary" size="sm" icon="delete" onClick={() => set(spec.list!.key, list.filter((_, at) => at !== index))}>
                  {t('studio.field.remove')}
                </Button>
              )}
            </div>
          ))}
          {!props.readOnly && list.length < spec.list.max && (
            <Button size="sm" icon="add" onClick={() => set(spec.list!.key, [...list, spec.list!.item === 'section' ? { heading: '', text: '' } : spec.list!.item === 'scene' ? { visual: '', voiceover: '', onScreenText: '', seconds: 3 } : ''])}>
              {t('studio.field.add')}
            </Button>
          )}
        </Fieldset>
      )}
    </div>
  );
}
