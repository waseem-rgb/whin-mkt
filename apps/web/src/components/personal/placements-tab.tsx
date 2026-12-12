'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type Block, keyPart, NEXT_STATUS, type PersonalOptions, type Placement, PLACEMENT_KINDS, type PlacementKind, STATUS_TONE } from '@/lib/personal';

type Draft = { brandId: string; name: string; kind: PlacementKind; page: string; blockId: string; category: 'promotional' | 'service'; everyDays: string; controlPct: string };
const blank = (brandId: string): Draft => ({ brandId, name: '', kind: 'banner', page: '/', blockId: '', category: 'promotional', everyDays: '7', controlPct: '10' });
const toDraft = (row: Placement): Draft => ({ brandId: row.brandId, name: row.name, kind: row.kind, page: row.page, blockId: row.blockId ?? '', category: row.category, everyDays: String(row.everyDays), controlPct: String(row.controlPct) });

/** The test page snippet: the browser SDK asks for this page's content (code, not visible text). */
function snippetFor(row: Placement): string {
  const page = row.page === '*' ? '/' : row.page.replace(/\*$/, '');
  return [
    '<script type="module">',
    "  import { createBrowserClient } from 'http://localhost:3200/sdk/whin-cdp.js';",
    "  const whin = createBrowserClient({ writeKey: '<JavaScript write key>', endpoint: 'http://localhost:4200/v1/public/cdp/batch' });",
    '  whin.consent({ analytics: true, marketing: true });',
    `  const page = await whin.personalise('${page}', { products: ['Steel pan', 'Garden hose'] });`,
    '  console.log(page.banners, page.products, page.popup);',
    '</script>',
  ].join('\n');
}

/** M26-04: banners, pop-ups and product sorting on websites and apps. */
export function PlacementsTab(props: { items: Placement[]; blocks: Block[]; options: PersonalOptions }) {
  const { t, locale } = useI18n();
  const formatNumber = (value: number) => new Intl.NumberFormat(locale).format(value);
  const toast = useToast();
  const [items, setItems] = useState(props.items);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [snippet, setSnippet] = useState<Placement | null>(null);
  const errors = fieldErrors(problem);
  const canEdit = props.options.can.edit;
  const blockName = (id: string | null) => props.blocks.find((block) => block.id === id)?.name ?? '–';

  function replace(row: Placement) {
    setItems((list) => {
      if (row.status === 'archived') return list.filter((item) => item.id !== row.id);
      const known = list.some((item) => item.id === row.id);
      return known ? list.map((item) => (item.id === row.id ? row : item)) : [row].concat(list);
    });
  }

  async function save() {
    if (!editing) return;
    const draft = editing.draft;
    setBusy('save');
    setProblem(null);
    const body = {
      ...(editing.id ? {} : { brandId: draft.brandId, kind: draft.kind }),
      name: draft.name,
      page: draft.page,
      ...(draft.kind === 'product_sort' ? {} : { blockId: draft.blockId || null }),
      ...(draft.kind === 'popup' ? { category: draft.category, everyDays: Number(draft.everyDays) } : {}),
      controlPct: Number(draft.controlPct),
    };
    const result = await api<Placement>(editing.id ? `/v1/personal/placements/${editing.id}` : '/v1/personal/placements', { method: editing.id ? 'PUT' : 'POST', body });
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

  async function move(row: Placement, status: Exclude<Placement['status'], 'draft'>) {
    setBusy(`${row.id}:${status}`);
    const result = await api<Placement>(`/v1/personal/placements/${row.id}/status`, { method: 'POST', body: { status } });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    replace(result.data);
  }

  const columns: GridColumn<Placement>[] = [
    { id: 'name', header: t('personal.col.name'), value: (row) => row.name, mobile: 'title', pinned: true },
    { id: 'kind', header: t('personal.place.kind'), value: (row) => row.kind, render: (row) => t(`personal.place.kind.${keyPart(row.kind)}` as MessageKey) },
    { id: 'page', header: t('personal.place.page'), value: (row) => row.page, render: (row) => <span className="personal-code">{row.page}</span> },
    { id: 'block', header: t('personal.place.block'), value: (row) => blockName(row.blockId), render: (row) => (row.kind === 'product_sort' ? t('personal.place.byReco') : blockName(row.blockId)), desktopOnly: true },
    { id: 'seen', header: t('personal.place.seen'), value: (row) => row.seen.people, render: (row) => t('personal.place.seenValue', { people: formatNumber(row.seen.people), control: formatNumber(row.seen.control), pct: row.controlPct }) },
    { id: 'status', header: t('personal.col.status'), value: (row) => row.status, render: (row) => <StatusChip tone={STATUS_TONE[row.status]}>{t(`personal.status.${row.status}` as MessageKey)}</StatusChip>, mobile: 'subtitle' },
    {
      id: 'actions',
      header: t('personal.col.actions'),
      render: (row) => (
        <span className="personal-actions">
          <Button size="sm" variant="outline" onClick={() => setSnippet(row)}>
            {t('personal.place.snippet')}
          </Button>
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
  const set = (change: Partial<Draft>) => setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...change } } : current));
  const brandBlocks = draft ? props.blocks.filter((block) => block.brandId === draft.brandId && block.status !== 'archived') : [];
  return (
    <div className="personal-stack">
      <Card
        title={t('personal.place.title')}
        titleAs="h2"
        actions={
          canEdit && !editing && props.options.brands.length > 0 ? (
            <Button variant="primary" onClick={() => setEditing({ id: null, draft: blank(props.options.brands[0]!.id) })}>
              {t('personal.place.new')}
            </Button>
          ) : undefined
        }
      >
        <p className="personal-muted">{t('personal.place.intro')}</p>
        {items.length === 0 ? <EmptyState title={t('personal.place.empty')} text={t('personal.place.emptyText')} /> : <DataGrid label={t('personal.place.title')} columns={columns} rows={items} rowKey={(row) => row.id} total={items.length} />}
      </Card>

      {snippet && (
        <Card title={t('personal.place.snippetTitle', { name: snippet.name })} titleAs="h2" actions={<Button size="sm" variant="tertiary" onClick={() => setSnippet(null)}>{t('personal.close')}</Button>}>
          <p className="personal-muted">{t('personal.place.snippetAbout')}</p>
          <pre className="personal-snippet" dir="ltr">
            <code>{snippetFor(snippet)}</code>
          </pre>
        </Card>
      )}

      {editing && draft && (
        <Card title={editing.id ? t('personal.place.editTitle') : t('personal.place.new')} titleAs="h2">
          <div className="personal-form">
            <div className="personal-row">
              {!editing.id && <SelectField label={t('personal.col.brand')} value={draft.brandId} onChange={(event) => set({ brandId: event.target.value, blockId: '' })} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} error={errors.brandId} />}
              <TextField label={t('personal.col.name')} value={draft.name} maxLength={120} onChange={(event) => set({ name: event.target.value })} error={errors.name} />
              {!editing.id && <SelectField label={t('personal.place.kind')} value={draft.kind} onChange={(event) => set({ kind: event.target.value as PlacementKind })} options={PLACEMENT_KINDS.map((kind) => ({ value: kind, label: t(`personal.place.kind.${keyPart(kind)}` as MessageKey) }))} error={errors.kind} />}
              <TextField label={t('personal.place.page')} help={t('personal.place.pageHint')} value={draft.page} maxLength={200} onChange={(event) => set({ page: event.target.value })} error={errors.page} />
            </div>
            <div className="personal-row">
              {draft.kind !== 'product_sort' && <SelectField label={t('personal.place.block')} value={draft.blockId} onChange={(event) => set({ blockId: event.target.value })} options={[{ value: '', label: t('personal.place.chooseBlock') }, ...brandBlocks.map((block) => ({ value: block.id, label: block.name }))]} error={errors.blockId} />}
              {draft.kind === 'popup' && (
                <>
                  <SelectField label={t('personal.place.category')} value={draft.category} onChange={(event) => set({ category: event.target.value as Draft['category'] })} options={[{ value: 'promotional', label: t('personal.place.category.promotional') }, { value: 'service', label: t('personal.place.category.service') }]} error={errors.category} />
                  <TextField type="number" min={1} max={365} label={t('personal.place.everyDays')} help={t('personal.place.everyDaysHint')} value={draft.everyDays} onChange={(event) => set({ everyDays: event.target.value })} error={errors.everyDays} />
                </>
              )}
              <SelectField label={t('personal.field.control')} value={draft.controlPct} onChange={(event) => set({ controlPct: event.target.value })} options={[5, 10, 15, 20, 25, 30, 40, 50].map((n) => ({ value: String(n), label: t('personal.controlShare', { n }) }))} error={errors.controlPct} />
            </div>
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
