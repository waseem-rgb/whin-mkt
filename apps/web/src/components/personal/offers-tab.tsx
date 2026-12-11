'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type BlockText, type Language, LANGUAGES, keyPart, NEXT_STATUS, OFFER_KINDS, type Offer, type OfferKind, type OfferSlot, type OfferTry, type PersonalOptions, type SlotLearning, STATUS_TONE } from '@/lib/personal';
import { TextFields, textsOf } from './blocks-tab';

type TextDraft = { title: string; text: string; button: string; url: string; imageUrl: string };
type Draft = { brandId: string; slot: string; name: string; kind: OfferKind; costPct: string; code: string; segmentId: string; position: string; content: Record<Language, TextDraft> };
const fromText = (text: BlockText | undefined): TextDraft => ({ title: text?.title ?? '', text: text?.text ?? '', button: text?.button ?? '', url: text?.url ?? '', imageUrl: text?.imageUrl ?? '' });
const blank = (brandId: string): Draft => ({ brandId, slot: '', name: '', kind: 'discount', costPct: '0', code: '', segmentId: '', position: '0', content: { en: fromText(undefined), ar: fromText(undefined), hi: fromText(undefined) } });
const toDraft = (offer: Offer): Draft => ({
  brandId: offer.brandId,
  slot: offer.slot,
  name: offer.name,
  kind: offer.kind,
  costPct: String(offer.costPct),
  code: offer.code ?? '',
  segmentId: offer.segmentId ?? '',
  position: String(offer.position),
  content: Object.fromEntries(LANGUAGES.map((language) => [language, fromText(offer.content[language])])) as Record<Language, TextDraft>,
});
const percent = (value: number | null) => (value === null ? '–' : `${Math.round(value * 1000) / 10}%`);

/** The context of a decision in words ("Top 20% · Buys mostly on discount"). */
export function useContextLabel() {
  const { t } = useI18n();
  return (context: string) => {
    const [band, discount] = context.split('|');
    const left = band && band !== 'none' ? t(`personal.value.clvBand.${band}` as MessageKey) : t('personal.context.noBand');
    const right = discount && discount !== 'none' ? t(`personal.value.discountBand.${discount}` as MessageKey) : t('personal.context.noDiscount');
    return `${left} · ${right}`;
  };
}

/** M26-02: offers competing in slots, what the bandit has learnt, and "Try for a person". */
export function OffersTab(props: { items: Offer[]; slots: OfferSlot[]; options: PersonalOptions }) {
  const { t } = useI18n();
  const toast = useToast();
  const contextLabel = useContextLabel();
  const [items, setItems] = useState(props.items);
  const [slots, setSlots] = useState(props.slots);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [learning, setLearning] = useState<SlotLearning | null>(null);
  const [trying, setTrying] = useState<{ slot: OfferSlot; contact: string; answer: OfferTry | null; problem: ApiProblem | null } | null>(null);
  const errors = fieldErrors(problem);
  const canEdit = props.options.can.edit;
  const offerName = (id: string) => items.find((item) => item.id === id)?.name ?? '–';

  function replace(offer: Offer) {
    setItems((list) => {
      if (offer.status === 'archived') return list.filter((item) => item.id !== offer.id);
      const known = list.some((item) => item.id === offer.id);
      return known ? list.map((item) => (item.id === offer.id ? offer : item)) : list.concat(offer);
    });
    if (!slots.some((slot) => slot.id === offer.slotId)) {
      const made: OfferSlot = { id: offer.slotId, brandId: offer.brandId, key: offer.slot, variable: `{{offer_${offer.slot}}}`, controlPct: 10 };
      setSlots((list) => list.concat(made));
    }
  }

  async function save() {
    if (!editing) return;
    const draft = editing.draft;
    setBusy('save');
    setProblem(null);
    const body = {
      ...(editing.id ? {} : { brandId: draft.brandId, slot: draft.slot }),
      name: draft.name,
      kind: draft.kind,
      costPct: Number(draft.costPct),
      code: draft.code || null,
      segmentId: draft.segmentId || null,
      position: Number(draft.position),
      content: textsOf(draft.content),
    };
    const result = await api<Offer>(editing.id ? `/v1/personal/offers/${editing.id}` : '/v1/personal/offers', { method: editing.id ? 'PUT' : 'POST', body });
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

  async function move(offer: Offer, status: Exclude<Offer['status'], 'draft'>) {
    setBusy(`${offer.id}:${status}`);
    const result = await api<Offer>(`/v1/personal/offers/${offer.id}/status`, { method: 'POST', body: { status } });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    replace(result.data);
  }

  async function showLearning(slot: OfferSlot) {
    setBusy(`learn:${slot.id}`);
    const result = await api<SlotLearning>(`/v1/personal/slots/${slot.id}/learning`);
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setLearning(result.data);
  }

  async function setControl(slot: OfferSlot, value: string) {
    const result = await api<OfferSlot>(`/v1/personal/slots/${slot.id}`, { method: 'PUT', body: { controlPct: Number(value) } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setSlots((list) => list.map((item) => (item.id === slot.id ? result.data : item)));
    toast.show({ tone: 'success', message: t('personal.saved') });
  }

  async function tryNow() {
    if (!trying) return;
    setBusy('try');
    const result = await api<OfferTry>(`/v1/personal/slots/${trying.slot.id}/try?contact=${encodeURIComponent(trying.contact)}`);
    setBusy(null);
    setTrying({ ...trying, answer: result.ok ? result.data : null, problem: result.ok ? null : result.problem });
  }

  const columns: GridColumn<Offer>[] = [
    { id: 'name', header: t('personal.col.name'), value: (row) => row.name, mobile: 'title', pinned: true },
    { id: 'kind', header: t('personal.offer.kind'), value: (row) => row.kind, render: (row) => t(`personal.offer.kind.${keyPart(row.kind)}` as MessageKey) },
    { id: 'cost', header: t('personal.offer.cost'), value: (row) => row.costPct, render: (row) => t('personal.offer.costValue', { n: row.costPct }) },
    { id: 'code', header: t('personal.offer.code'), value: (row) => row.code ?? '', render: (row) => row.code ?? '–', desktopOnly: true },
    { id: 'status', header: t('personal.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={STATUS_TONE[row.status]}>{t(`personal.status.${row.status}` as MessageKey)}</StatusChip>, mobile: 'subtitle' },
    {
      id: 'actions',
      header: t('personal.col.actions'),
      render: (row) =>
        canEdit ? (
          <span className="personal-actions">
            <Button size="sm" variant="tertiary" onClick={() => setEditing({ id: row.id, draft: toDraft(row) })}>
              {t('personal.edit')}
            </Button>
            {NEXT_STATUS[row.status].map((status) => (
              <Button key={status} size="sm" variant="outline" loading={busy === `${row.id}:${status}`} onClick={() => void move(row, status)}>
                {t(`personal.to.${status}` as MessageKey)}
              </Button>
            ))}
          </span>
        ) : null,
    },
  ];

  const draft = editing?.draft;
  const set = (change: Partial<Draft>) => setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...change } } : current));
  return (
    <div className="personal-stack">
      <Card
        title={t('personal.offers.title')}
        titleAs="h2"
        actions={
          canEdit && !editing && props.options.brands.length > 0 ? (
            <Button variant="primary" onClick={() => setEditing({ id: null, draft: blank(props.options.brands[0]!.id) })}>
              {t('personal.offers.new')}
            </Button>
          ) : undefined
        }
      >
        <p className="personal-muted">{t('personal.offers.intro')}</p>
        {slots.length === 0 && <EmptyState title={t('personal.offers.empty')} text={t('personal.offers.emptyText')} />}
      </Card>

      {slots.map((slot) => {
        const rows = items.filter((item) => item.slotId === slot.id);
        return (
          <Card
            key={slot.id}
            title={t('personal.offers.slot', { slot: slot.key })}
            titleAs="h3"
            actions={
              <span className="personal-actions">
                <Button size="sm" variant="outline" loading={busy === `learn:${slot.id}`} onClick={() => void showLearning(slot)}>
                  {t('personal.offers.learning')}
                </Button>
                {props.options.can.preview && (
                  <Button size="sm" variant="tertiary" onClick={() => setTrying({ slot, contact: '', answer: null, problem: null })}>
                    {t('personal.offers.try')}
                  </Button>
                )}
              </span>
            }
          >
            <p className="personal-muted">
              <span className="personal-code">{slot.variable}</span> · {t('personal.controlShare', { n: slot.controlPct })}
            </p>
            {canEdit && (
              <div className="personal-row">
                <SelectField label={t('personal.field.control')} value={String(slot.controlPct)} onChange={(event) => void setControl(slot, event.target.value)} options={[5, 10, 15, 20, 25, 30, 40, 50].map((n) => ({ value: String(n), label: t('personal.controlShare', { n }) }))} />
              </div>
            )}
            {rows.length > 0 && <DataGrid label={t('personal.offers.slot', { slot: slot.key })} columns={columns} rows={rows} rowKey={(row) => row.id} total={rows.length} />}
          </Card>
        );
      })}

      {learning && (
        <Card title={t('personal.offers.learningTitle', { slot: learning.slot.key })} titleAs="h2" actions={<Button size="sm" variant="tertiary" onClick={() => setLearning(null)}>{t('personal.close')}</Button>}>
          <p className="personal-muted">{t('personal.offers.learningAbout', { n: learning.learningMin })}</p>
          <ul className="personal-list">
            {learning.totals.map((total) => (
              <li key={total.offerId}>
                <strong>{total.name}</strong>: {t('personal.offers.measured', { shown: total.shown, bought: total.bought })} {total.learning && <StatusChip tone="warning">{t('personal.offers.stillLearning')}</StatusChip>}
              </li>
            ))}
          </ul>
          {learning.contexts.length === 0 ? (
            <p>{t('personal.offers.noOutcomes')}</p>
          ) : (
            learning.contexts.map((context) => (
              <section key={context.context} className="personal-version">
                <h4>{contextLabel(context.context)}</h4>
                <ul className="personal-list">
                  {context.offers.map((item) => (
                    <li key={item.offerId}>
                      {t('personal.offers.contextLine', { name: offerName(item.offerId), shown: item.shown, bought: item.bought, rate: percent(item.rate), share: percent(item.share) })}
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </Card>
      )}

      {trying && (
        <Card title={t('personal.offers.tryTitle', { slot: trying.slot.key })} titleAs="h2">
          <div className="personal-form">
            <div className="personal-row">
              <TextField label={t('personal.preview.contact')} value={trying.contact} onChange={(event) => setTrying({ ...trying, contact: event.target.value })} error={trying.problem ? trying.problem.message : undefined} />
            </div>
            <div className="personal-actions">
              <Button variant="tertiary" onClick={() => setTrying(null)}>
                {t('personal.close')}
              </Button>
              <Button variant="primary" loading={busy === 'try'} disabled={!trying.contact.trim()} onClick={() => void tryNow()}>
                {t('personal.preview.run')}
              </Button>
            </div>
            {trying.answer && (
              <div className="personal-version" aria-live="polite">
                <p>
                  <strong>{trying.answer.offer ? trying.answer.offer.name : t('personal.offers.none')}</strong> <StatusChip tone={trying.answer.arm === 'personal' ? 'success' : 'neutral'}>{t(`personal.arm.${trying.answer.arm}` as MessageKey)}</StatusChip>
                </p>
                {trying.answer.context && <p className="personal-muted">{t('personal.offers.context', { context: contextLabel(trying.answer.context) })}</p>}
                {trying.answer.text && (
                  <div dir={trying.answer.language === 'ar' ? 'rtl' : 'ltr'} lang={trying.answer.language ?? undefined}>
                    <strong>{trying.answer.text.title}</strong>
                    <p className="personal-muted">{trying.answer.text.text}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>
      )}

      {editing && draft && (
        <Card title={editing.id ? t('personal.offers.editTitle') : t('personal.offers.new')} titleAs="h2">
          <div className="personal-form">
            <div className="personal-row">
              {!editing.id && <SelectField label={t('personal.col.brand')} value={draft.brandId} onChange={(event) => set({ brandId: event.target.value })} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} error={errors.brandId} />}
              {!editing.id && <TextField label={t('personal.offer.slot')} help={t('personal.offer.slotHint')} value={draft.slot} maxLength={30} onChange={(event) => set({ slot: event.target.value.toLowerCase() })} error={errors.slot} />}
              <TextField label={t('personal.col.name')} value={draft.name} maxLength={120} onChange={(event) => set({ name: event.target.value })} error={errors.name} />
              <SelectField label={t('personal.offer.kind')} value={draft.kind} onChange={(event) => set({ kind: event.target.value as OfferKind })} options={OFFER_KINDS.map((kind) => ({ value: kind, label: t(`personal.offer.kind.${keyPart(kind)}` as MessageKey) }))} error={errors.kind} />
            </div>
            <div className="personal-row">
              <TextField type="number" min={0} max={100} step="0.5" label={t('personal.offer.cost')} help={t('personal.offer.costHint')} value={draft.costPct} onChange={(event) => set({ costPct: event.target.value })} error={errors.costPct} />
              <TextField label={t('personal.offer.code')} value={draft.code} maxLength={40} onChange={(event) => set({ code: event.target.value })} error={errors.code} />
              <SelectField label={t('personal.offer.audience')} value={draft.segmentId} onChange={(event) => set({ segmentId: event.target.value })} options={[{ value: '', label: t('personal.offer.everyone') }, ...props.options.audiences.map((item) => ({ value: item.id, label: item.name }))]} error={errors.segmentId} />
              <TextField type="number" min={0} max={999} label={t('personal.offer.position')} help={t('personal.offer.positionHint')} value={draft.position} onChange={(event) => set({ position: event.target.value })} error={errors.position} />
            </div>
            <TextFields content={draft.content} field="content" errors={errors} onChange={(language, field, value) => set({ content: { ...draft.content, [language]: { ...draft.content[language], [field]: value } } })} />
            <div className="personal-actions">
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
