'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, Modal, SelectField, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import type { MessageKey } from '@/i18n/catalogue';
import { api, fieldErrors } from '@/lib/api-client';
import { countsText, FILTER_OPERATORS, MATCH_KEYS, type WarehouseAudience, type WarehouseFilter, type WarehouseModel, type WarehouseOverview } from '@/lib/connectors';

type Kind = 'models' | 'audiences';
type Draft = { name: string; table: string; filterColumn: string; filterOperator: string; filterValue: string; matchOn: string; keyColumn: string; everyMinutes: string; fieldMap: string };
const EMPTY: Draft = { name: '', table: '', filterColumn: '', filterOperator: '=', filterValue: '', matchOn: 'email', keyColumn: 'email', everyMinutes: '', fieldMap: '' };

/** The filter as the API takes it: none without a column; a number or true/false when the text is one. */
function readFilter(draft: Draft): WarehouseFilter | null {
  const column = draft.filterColumn.trim();
  if (!column) return null;
  const text = draft.filterValue.trim();
  const value = /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text === 'true' ? true : text === 'false' ? false : draft.filterValue;
  return { column, operator: draft.filterOperator as WarehouseFilter['operator'], value };
}

const filterText = (row: WarehouseModel | WarehouseAudience) => (row.table ? `${row.table}${row.filter ? ` · ${row.filter.column} ${row.filter.operator} ${String(row.filter.value)}` : ''}` : '—');

/** "column = custom:key" lines → { column: target }. */
function readFieldMap(text: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const [column, target] = line.split('=').map((part) => part.trim());
    if (column && target) map[column] = target;
  }
  return map;
}

/** M22-07: a warehouse's tables, reverse ETL models and audiences. */
export function WarehousePanel(props: { provider: string; manage: boolean; lists: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<WarehouseOverview | null>(null);
  const [editing, setEditing] = useState<{ kind: Kind; draft: Draft } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const base = `/v1/connectors/${props.provider}/warehouse`;

  const load = useCallback(async () => {
    const result = await api<WarehouseOverview>(base);
    if (result.ok) setData(result.data);
  }, [base]);
  useEffect(() => {
    void load();
  }, [load]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const { kind, draft } = editing;
    const body = { name: draft.name, table: draft.table, filter: readFilter(draft), matchOn: draft.matchOn, keyColumn: draft.keyColumn, everyMinutes: draft.everyMinutes ? Number(draft.everyMinutes) : null, ...(kind === 'models' && { fieldMap: readFieldMap(draft.fieldMap) }) };
    setBusy('save');
    const result = await api(`${base}/${kind}`, { method: 'POST', body });
    setBusy(null);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      return;
    }
    setEditing(null);
    toast.show({ tone: 'success', message: t('hub.warehouse.saved') });
    await load();
  }

  async function run(kind: Kind, id: string) {
    setBusy(id);
    const result = await api<{ counts: Record<string, number> }>(`${base}/${kind}/${id}/run`, { method: 'POST' });
    setBusy(null);
    if (result.ok) toast.show({ tone: 'success', message: countsText(t, { [kind]: result.data.counts }) });
    else toast.show({ tone: 'error', message: result.problem.message });
    await load();
  }

  async function remove(kind: Kind, id: string) {
    setBusy(id);
    await api(`${base}/${kind}/${id}`, { method: 'DELETE' });
    setBusy(null);
    await load();
  }

  const lastRun = (row: WarehouseModel | WarehouseAudience) => (row.lastRunAt ? `${formatDateTime(t, row.lastRunAt, props.timeZone)} · ${countsText(t, { [row.id]: row.lastCounts }).replace(/^[^:]*: /, '')}` : t('hub.warehouse.never'));
  const actions = (kind: Kind, row: WarehouseModel | WarehouseAudience, allowed: boolean) =>
    allowed ? (
      <span className="hub-actions">
        <Button size="sm" icon="refresh" loading={busy === row.id} onClick={() => void run(kind, row.id)}>
          {t('hub.warehouse.runNow')}
        </Button>
        <Button size="sm" variant="tertiary" icon="delete" onClick={() => void remove(kind, row.id)}>
          {t('hub.warehouse.delete')}
        </Button>
      </span>
    ) : null;
  const modelColumns: GridColumn<WarehouseModel>[] = [
    { id: 'name', header: t('hub.warehouse.name'), value: (row) => row.name, mobile: 'title' },
    { id: 'source', header: t('hub.warehouse.source'), value: filterText, render: (row) => <bdi dir="ltr">{filterText(row)}</bdi> },
    { id: 'match', header: t('hub.warehouse.matchOn'), value: (row) => row.matchOn, render: (row) => t(MATCH_KEYS[row.matchOn]) },
    { id: 'fields', header: t('hub.warehouse.fields'), value: (row) => Object.values(row.fieldMap).join(', ') },
    { id: 'status', header: t('hub.warehouse.status'), value: (row) => row.status, render: (row) => <StatusChip tone={row.lastError ? 'error' : row.status === 'active' ? 'success' : 'neutral'}>{row.lastError ? t('hub.warehouse.failed') : row.status === 'active' ? t('hub.warehouse.active') : t('hub.warehouse.paused')}</StatusChip>, mobile: 'subtitle' },
    { id: 'last', header: t('hub.warehouse.lastRun'), value: (row) => row.lastRunAt ?? '', render: lastRun },
    { id: 'actions', header: t('hub.warehouse.actions'), render: (row) => actions('models', row, props.manage) },
  ];
  const audienceColumns: GridColumn<WarehouseAudience>[] = [
    { id: 'name', header: t('hub.warehouse.name'), value: (row) => row.name, mobile: 'title' },
    { id: 'source', header: t('hub.warehouse.source'), value: filterText, render: (row) => <bdi dir="ltr">{filterText(row)}</bdi> },
    { id: 'list', header: t('hub.warehouse.list'), value: (row) => row.listName ?? '—' },
    { id: 'status', header: t('hub.warehouse.status'), value: (row) => row.status, render: (row) => <StatusChip tone={row.lastError ? 'error' : row.status === 'active' ? 'success' : 'neutral'}>{row.lastError ? t('hub.warehouse.failed') : row.status === 'active' ? t('hub.warehouse.active') : t('hub.warehouse.paused')}</StatusChip>, mobile: 'subtitle' },
    { id: 'last', header: t('hub.warehouse.lastRun'), value: (row) => row.lastRunAt ?? '', render: lastRun },
    { id: 'actions', header: t('hub.warehouse.actions'), render: (row) => actions('audiences', row, props.manage && props.lists) },
  ];
  const set = (patch: Partial<Draft>) => setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...patch } } : current));

  return (
    <>
      <Card title={t('hub.warehouse.tables')} icon="list">
        <p className="hub-note">{t('hub.warehouse.tablesNote')}</p>
        {data?.tables.length ? (
          <ul className="hub-rules">
            {data.tables.map((table) => (
              <li key={table.name}>
                <code>{table.name}</code> · {t('hub.warehouse.rows', { count: table.rows })} · {table.columns.join(', ')}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon="list" title={t('hub.warehouse.noTables')} />
        )}
      </Card>
      <Card
        title={t('hub.warehouse.models')}
        icon="import-data"
        actions={props.manage ? <Button icon="add" onClick={() => { setErrors({}); setEditing({ kind: 'models', draft: { ...EMPTY, fieldMap: 'lifetime_value = custom:lifetime_value' } }); }}>{t('hub.warehouse.addModel')}</Button> : null}
      >
        <p className="hub-note">{t('hub.warehouse.modelsNote')}</p>
        <DataGrid label={t('hub.warehouse.models')} columns={modelColumns} rows={data?.models ?? []} rowKey={(row) => row.id} empty={<EmptyState icon="import-data" title={t('hub.warehouse.noModels')} />} />
      </Card>
      <Card
        title={t('hub.warehouse.audiences')}
        icon="customers"
        actions={props.manage && props.lists ? <Button icon="add" onClick={() => { setErrors({}); setEditing({ kind: 'audiences', draft: EMPTY }); }}>{t('hub.warehouse.addAudience')}</Button> : null}
      >
        <p className="hub-note">{t('hub.warehouse.audiencesNote')}</p>
        <DataGrid label={t('hub.warehouse.audiences')} columns={audienceColumns} rows={data?.audiences ?? []} rowKey={(row) => row.id} empty={<EmptyState icon="customers" title={t('hub.warehouse.noAudiences')} />} />
      </Card>
      {editing && (
        <Modal
          open
          title={editing.kind === 'models' ? t('hub.warehouse.addModel') : t('hub.warehouse.addAudience')}
          onClose={() => setEditing(null)}
          footer={
            <>
              <Button variant="tertiary" onClick={() => setEditing(null)}>
                {t('hub.warehouse.cancel')}
              </Button>
              <Button type="submit" form="hub-warehouse-form" variant="primary" icon="save" loading={busy === 'save'}>
                {t('hub.warehouse.save')}
              </Button>
            </>
          }
        >
          <form id="hub-warehouse-form" className="hub-form" onSubmit={(event) => void save(event)}>
            <TextField label={t('hub.warehouse.name')} value={editing.draft.name} maxLength={120} error={errors.name} onChange={(event) => set({ name: event.target.value })} />
            {data?.tables.length ? (
              <SelectField label={t('hub.warehouse.table')} value={editing.draft.table} error={errors.table} options={[{ value: '', label: t('hub.warehouse.pickTable') }, ...data.tables.map((table) => ({ value: table.name, label: table.name }))]} onChange={(event) => set({ table: event.target.value })} />
            ) : (
              <TextField label={t('hub.warehouse.table')} help={t('hub.warehouse.tableHint')} value={editing.draft.table} maxLength={190} error={errors.table} onChange={(event) => set({ table: event.target.value })} />
            )}
            <TextField label={t('hub.warehouse.filterColumn')} help={t('hub.warehouse.filterColumnHint')} value={editing.draft.filterColumn} maxLength={63} error={errors['filter.column']} onChange={(event) => set({ filterColumn: event.target.value })} />
            {editing.draft.filterColumn.trim() && (
              <>
                <SelectField label={t('hub.warehouse.filterOperator')} value={editing.draft.filterOperator} error={errors['filter.operator']} options={FILTER_OPERATORS.map((value) => ({ value, label: t(OPERATOR_KEYS[value]) }))} onChange={(event) => set({ filterOperator: event.target.value })} />
                <TextField label={t('hub.warehouse.filterValue')} help={t('hub.warehouse.filterValueHint')} value={editing.draft.filterValue} maxLength={200} error={errors['filter.value']} onChange={(event) => set({ filterValue: event.target.value })} />
              </>
            )}
            <SelectField
              label={t('hub.warehouse.matchOn')}
              value={editing.draft.matchOn}
              options={(['email', 'phone', 'user_id'] as const).map((value) => ({ value, label: t(MATCH_KEYS[value]) }))}
              onChange={(event) => set({ matchOn: event.target.value })}
            />
            <TextField label={t('hub.warehouse.keyColumn')} value={editing.draft.keyColumn} maxLength={63} error={errors.keyColumn} onChange={(event) => set({ keyColumn: event.target.value })} />
            {editing.kind === 'models' && <TextAreaField label={t('hub.warehouse.fieldMap')} help={t('hub.warehouse.fieldMapHint')} value={editing.draft.fieldMap} error={errors.fieldMap ?? Object.entries(errors).find(([key]) => key.startsWith('fieldMap.'))?.[1]} onChange={(event) => set({ fieldMap: event.target.value })} />}
            <SelectField
              label={t('hub.warehouse.every')}
              value={editing.draft.everyMinutes}
              options={[
                { value: '', label: t('hub.warehouse.byHand') },
                { value: '60', label: t('hub.warehouse.hourly') },
                { value: '360', label: t('hub.warehouse.sixHours') },
                { value: '1440', label: t('hub.warehouse.daily') },
              ]}
              onChange={(event) => set({ everyMinutes: event.target.value })}
            />
          </form>
        </Modal>
      )}
    </>
  );
}

const OPERATOR_KEYS = {
  '=': 'hub.warehouse.op.equals',
  '!=': 'hub.warehouse.op.notEquals',
  '>': 'hub.warehouse.op.greater',
  '>=': 'hub.warehouse.op.greaterOrEqual',
  '<': 'hub.warehouse.op.less',
  '<=': 'hub.warehouse.op.lessOrEqual',
} as const satisfies Record<WarehouseFilter['operator'], MessageKey>;
