'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, SelectField, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';

type Language = 'en' | 'ar' | 'hi';
type Text = { title: string; text: string; button: string | null };
export type InAppMessage = {
  id: string;
  brandId: string;
  name: string;
  placement: 'banner' | 'modal';
  category: 'promotional' | 'service';
  content: Partial<Record<Language, Text>>;
  buttonUrl: string | null;
  imageUrl: string | null;
  segmentId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  status: 'draft' | 'live' | 'paused' | 'ended';
  numbers: { given: number; shown: number; clicked: number; dismissed: number };
};
export type InAppOptions = { brands: { id: string; name: string }[]; audiences: { id: string; name: string; kind: string }[] };

const LANGUAGES: Language[] = ['en', 'ar', 'hi'];
const URL_HINT = 'https://';
const STATUS_TONE = { draft: 'neutral', live: 'success', paused: 'warning', ended: 'neutral' } as const;
const NEXT: Record<InAppMessage['status'], ('live' | 'paused' | 'ended')[]> = { draft: ['live', 'ended'], live: ['paused', 'ended'], paused: ['live', 'ended'], ended: [] };
const local = (iso: string | null) => (iso ? iso.slice(0, 16) : '');

type Draft = { brandId: string; name: string; placement: 'banner' | 'modal'; category: 'promotional' | 'service'; content: Record<Language, { title: string; text: string; button: string }>; buttonUrl: string; imageUrl: string; segmentId: string; startsAt: string; endsAt: string };
const blank = (brandId: string): Draft => ({ brandId, name: '', placement: 'banner', category: 'promotional', content: { en: { title: '', text: '', button: '' }, ar: { title: '', text: '', button: '' }, hi: { title: '', text: '', button: '' } }, buttonUrl: '', imageUrl: '', segmentId: '', startsAt: '', endsAt: '' });
const fromMessage = (message: InAppMessage): Draft => ({
  brandId: message.brandId,
  name: message.name,
  placement: message.placement,
  category: message.category,
  content: Object.fromEntries(LANGUAGES.map((language) => entry(language, { title: message.content[language]?.title ?? '', text: message.content[language]?.text ?? '', button: message.content[language]?.button ?? '' }))) as Draft['content'],
  buttonUrl: message.buttonUrl ?? '',
  imageUrl: message.imageUrl ?? '',
  segmentId: message.segmentId ?? '',
  startsAt: local(message.startsAt),
  endsAt: local(message.endsAt),
});

/** One [language, value] pair for Object.fromEntries. */
function entry<T>(language: string, value: T): [string, T] {
  return [language, value];
}

/** Campaigns › In-app messages (M20-06): banners and modals the SDKs show to identified people. */
export function InAppMessages(props: { items: InAppMessage[]; options: InAppOptions; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState(props.items);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const brandName = (id: string) => props.options.brands.find((brand) => brand.id === id)?.name ?? '–';

  function replace(message: InAppMessage) {
    setItems((list) => (list.some((item) => item.id === message.id) ? list.map((item) => (item.id === message.id ? message : item)) : [message, ...list]));
  }

  async function save() {
    if (!editing) return;
    setBusy('save');
    setProblem(null);
    const draft = editing.draft;
    const content = Object.fromEntries(LANGUAGES.filter((language) => draft.content[language].title.trim() || draft.content[language].text.trim()).map((language) => entry(language, { title: draft.content[language].title, text: draft.content[language].text, button: draft.content[language].button || null })));
    const body = { ...(editing.id ? {} : { brandId: draft.brandId }), name: draft.name, placement: draft.placement, category: draft.category, content, buttonUrl: draft.buttonUrl || null, imageUrl: draft.imageUrl || null, segmentId: draft.segmentId || null, startsAt: draft.startsAt ? new Date(draft.startsAt).toISOString() : null, endsAt: draft.endsAt ? new Date(draft.endsAt).toISOString() : null };
    const result = await api<InAppMessage>(editing.id ? `/v1/inapp/messages/${editing.id}` : '/v1/inapp/messages', { method: editing.id ? 'PUT' : 'POST', body });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    replace(result.data);
    setEditing(null);
    toast.show({ tone: 'success', message: t('sending.inapp.saved') });
  }

  async function move(message: InAppMessage, status: 'live' | 'paused' | 'ended') {
    setBusy(`${message.id}:${status}`);
    const result = await api<InAppMessage>(`/v1/inapp/messages/${message.id}/status`, { method: 'POST', body: { status } });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    replace(result.data);
  }

  const columns: GridColumn<InAppMessage>[] = [
    { id: 'name', header: t('sending.inapp.col.name'), value: (row) => row.name, mobile: 'title', pinned: true },
    { id: 'brand', header: t('sending.inapp.col.brand'), value: (row) => brandName(row.brandId), desktopOnly: true },
    { id: 'placement', header: t('sending.inapp.col.placement'), value: (row) => t(`sending.inapp.placement.${row.placement}` as MessageKey) },
    { id: 'status', header: t('sending.inapp.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={STATUS_TONE[row.status]}>{t(`sending.inapp.status.${row.status}` as MessageKey)}</StatusChip>, mobile: 'subtitle' },
    { id: 'numbers', header: t('sending.inapp.col.numbers'), value: (row) => row.numbers.shown, render: (row) => t('sending.inapp.numbers', { given: row.numbers.given, shown: row.numbers.shown, clicked: row.numbers.clicked, dismissed: row.numbers.dismissed }) },
    { id: 'ends', header: t('sending.inapp.col.ends'), value: (row) => row.endsAt ?? '', render: (row) => (row.endsAt ? formatDateTime(t, row.endsAt, props.timeZone) : '–'), desktopOnly: true },
  ];
  const actionColumn: GridColumn<InAppMessage> = {
    id: 'actions',
    header: t('sending.inapp.col.actions'),
    render: (row) => (
      <span className="send-actions">
        {row.status !== 'ended' && (
          <Button size="sm" variant="tertiary" onClick={() => setEditing({ id: row.id, draft: fromMessage(row) })}>
            {t('sending.inapp.edit')}
          </Button>
        )}
        {NEXT[row.status].map((status) => (
          <Button key={status} size="sm" variant="outline" loading={busy === `${row.id}:${status}`} onClick={() => void move(row, status)}>
            {t(`sending.inapp.to.${status}` as MessageKey)}
          </Button>
        ))}
      </span>
    ),
  };

  const draft = editing?.draft;
  const set = (change: Partial<Draft>) => setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...change } } : current));
  const setText = (language: Language, field: 'title' | 'text' | 'button', value: string) => setEditing((current) => (current ? { ...current, draft: { ...current.draft, content: { ...current.draft.content, [language]: { ...current.draft.content[language], [field]: value } } } } : current));
  return (
    <>
      <Card
        title={t('sending.inapp.title')}
        titleAs="h2"
        actions={
          props.canEdit && !editing && props.options.brands.length > 0 ? (
            <Button variant="primary" onClick={() => setEditing({ id: null, draft: blank(props.options.brands[0]!.id) })}>
              {t('sending.inapp.new')}
            </Button>
          ) : undefined
        }
      >
        <p className="push-muted">{t('sending.inapp.intro')}</p>
        {items.length === 0 ? <EmptyState title={t('sending.inapp.empty')} text={t('sending.inapp.emptyText')} /> : <DataGrid label={t('sending.inapp.title')} columns={props.canEdit ? [...columns, actionColumn] : columns} rows={items} rowKey={(row) => row.id} total={items.length} />}
      </Card>
      {editing && draft && (
        <Card title={editing.id ? t('sending.inapp.editTitle') : t('sending.inapp.new')} titleAs="h2">
          <div className="send-form">
            <div className="send-row">
              {!editing.id && <SelectField label={t('sending.inapp.col.brand')} value={draft.brandId} onChange={(event) => set({ brandId: event.target.value })} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} error={errors.brandId} />}
              <TextField label={t('sending.inapp.col.name')} value={draft.name} maxLength={120} onChange={(event) => set({ name: event.target.value })} error={errors.name} />
            </div>
            <div className="send-row">
              <SelectField label={t('sending.inapp.col.placement')} value={draft.placement} onChange={(event) => set({ placement: event.target.value as Draft['placement'] })} options={(['banner', 'modal'] as const).map((value) => ({ value, label: t(`sending.inapp.placement.${value}` as MessageKey) }))} />
              <SelectField label={t('sending.inapp.category')} value={draft.category} onChange={(event) => set({ category: event.target.value as Draft['category'] })} options={(['promotional', 'service'] as const).map((value) => ({ value, label: t(`push.category.${value}` as MessageKey) }))} />
              <SelectField label={t('sending.inapp.audience')} value={draft.segmentId} onChange={(event) => set({ segmentId: event.target.value })} options={[{ value: '', label: t('sending.inapp.everyone') }, ...props.options.audiences.map((item) => ({ value: item.id, label: item.name }))]} error={errors.segmentId} />
            </div>
            {LANGUAGES.map((language) => (
              <fieldset key={language} className="send-form" dir={language === 'ar' ? 'rtl' : 'ltr'} lang={language}>
                <legend>{t(`sending.voice.lang.${language}` as MessageKey)}</legend>
                <TextField label={t('sending.inapp.titleField')} value={draft.content[language].title} maxLength={80} onChange={(event) => setText(language, 'title', event.target.value)} error={errors[`content.${language}.title`]} />
                <TextAreaField wide rows={2} label={t('sending.inapp.text')} value={draft.content[language].text} maxLength={500} onChange={(event) => setText(language, 'text', event.target.value)} error={errors[`content.${language}.text`]} />
                <TextField label={t('sending.inapp.button')} value={draft.content[language].button} maxLength={30} onChange={(event) => setText(language, 'button', event.target.value)} error={errors[`content.${language}.button`]} />
              </fieldset>
            ))}
            <div className="send-row">
              <TextField label={t('sending.inapp.buttonUrl')} value={draft.buttonUrl} placeholder={URL_HINT} onChange={(event) => set({ buttonUrl: event.target.value })} error={errors.buttonUrl} />
              <TextField label={t('sending.inapp.imageUrl')} value={draft.imageUrl} placeholder={URL_HINT} onChange={(event) => set({ imageUrl: event.target.value })} error={errors.imageUrl} />
            </div>
            <div className="send-row">
              <TextField type="datetime-local" label={t('sending.inapp.starts')} value={draft.startsAt} onChange={(event) => set({ startsAt: event.target.value })} error={errors.startsAt} />
              <TextField type="datetime-local" label={t('sending.inapp.ends')} value={draft.endsAt} onChange={(event) => set({ endsAt: event.target.value })} error={errors.endsAt} />
            </div>
            <div className="send-actions">
              <Button variant="tertiary" onClick={() => setEditing(null)}>
                {t('sending.postal.cancel')}
              </Button>
              <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>
                {t('sending.inapp.save')}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </>
  );
}
