'use client';

import { Button, Card, CheckboxField, ConfirmDialog, DataGrid, IconButton, PageHeader, SegmentedControl, SelectField, StatusChip, SupportBanner, TabPanel, Tabs, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type Caps, fromLocalInput, POPUP_BLOCK_TYPES, POPUP_STATUS_TONE, type PageDocument, type PagesOptions, type PopupDefinition, type PopupDetail, type Trigger, type UrlRule, toLocalInput } from '@/lib/pages';
import { BlockEditor, PageFrame } from './block-editor';
import { CopyField } from './domains-panel';
import { useBrandImages, usePreview } from './page-builder';

type Tab = 'content' | 'rules' | 'results';

/**
 * The pop-up builder (M08-03): one variant (or two for an A/B test) made of a few blocks, when it
 * shows (on load, after some seconds, after scrolling, when leaving on a computer; on which pages),
 * how often (caps), its dates, and the results per variant — a person picks the winner.
 */
export function PopupBuilder(props: { initial: PopupDetail; options: PagesOptions; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [detail, setDetail] = useState(props.initial);
  const [definition, setDefinition] = useState<PopupDefinition>(props.initial.definition);
  const [name, setName] = useState(props.initial.name);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<Tab>('content');
  const [variant, setVariant] = useState<'a' | 'b'>('a');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [archiving, setArchiving] = useState(false);
  const readOnly = !props.canEdit || detail.status === 'archived';
  const images = useBrandImages(detail.brand.id);
  const forms = props.options.forms.filter((form) => form.brandId === detail.brand.id);
  const errors = fieldErrors(problem);
  const shown = variant === 'b' && definition.ab.enabled ? 'b' : 'a';
  const preview = usePreview(`/v1/popups/${detail.id}/preview`, { definition, variant: shown });

  const change = (update: (current: PopupDefinition) => PopupDefinition) => {
    setDefinition((current) => update(structuredClone(current)));
    setDirty(true);
  };
  const setTrigger = (patch: Partial<Trigger>) => change((current) => ({ ...current, trigger: { ...current.trigger, ...patch } }));
  const setCaps = (patch: Partial<Caps>) => change((current) => ({ ...current, caps: { ...current.caps, ...patch } }));
  const setRule = (index: number, patch: Partial<UrlRule>) => change((current) => ({ ...current, pages: current.pages.map((rule, at) => (at === index ? { ...rule, ...patch } : rule)) }));
  const number = (value: string) => (value === '' ? NaN : Number(value));

  async function save(): Promise<boolean> {
    setBusy('save');
    setProblem(null);
    const result = await api<PopupDetail>(`/v1/popups/${detail.id}`, { method: 'PUT', body: { name, definition } });
    setBusy('');
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return false;
    }
    setDetail(result.data);
    setDefinition(result.data.definition);
    setDirty(false);
    toast.show({ tone: 'success', message: t('pages.popup.saved') });
    return true;
  }

  async function setStatus(status: 'on' | 'off' | 'archived') {
    if (status === 'on' && dirty && !(await save())) return;
    setBusy(status);
    const result = await api<PopupDetail | { archived: true }>(`/v1/popups/${detail.id}/status`, { method: 'POST', body: { status } });
    setBusy('');
    setArchiving(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    if (status === 'archived') {
      router.push('/pages?tab=popups');
      return;
    }
    setDetail(result.data as PopupDetail);
    toast.show({ tone: 'success', message: t(`pages.popup.turned.${status}` as MessageKey) });
  }

  async function pickWinner(winner: 'a' | 'b' | null) {
    setBusy(`winner:${winner}`);
    const result = await api<PopupDetail>(`/v1/popups/${detail.id}/winner`, { method: 'POST', body: { variant: winner } });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setDetail(result.data);
    toast.show({ tone: 'success', message: winner ? t('pages.popup.winnerPicked', { variant: winner.toUpperCase() }) : t('pages.popup.winnerCleared') });
  }

  const problems = (problem?.fields ?? []).map((item) => `${item.field.replace(/^definition\./, '')}: ${item.message}`);

  const actions = !readOnly && (
    <>
      {detail.status === 'on' ? (
        <Button icon="lock" loading={busy === 'off'} onClick={() => void setStatus('off')}>
          {t('pages.popup.turnOff')}
        </Button>
      ) : (
        <Button icon="check" loading={busy === 'on'} onClick={() => void setStatus('on')}>
          {t('pages.popup.turnOn')}
        </Button>
      )}
      <Button variant="primary" icon="save" loading={busy === 'save'} disabled={!dirty} onClick={() => void save()}>
        {t('pages.popup.save')}
      </Button>
    </>
  );

  const editVariant = (key: 'a' | 'b') => (
    <BlockEditor
      blocks={(definition.variants[key] ?? definition.variants.a).blocks}
      onChange={(blocks) => change((current) => ({ ...current, variants: { ...current.variants, [key]: { ...(current.variants[key] ?? current.variants.a), blocks } as PageDocument } }))}
      types={POPUP_BLOCK_TYPES}
      language={detail.language}
      readOnly={readOnly}
      forms={forms}
      images={images}
      problems={errors}
      prefix={`definition.variants.${key}.`}
    />
  );

  return (
    <>
      <PageHeader
        title={name || detail.name}
        breadcrumbs={[{ label: t('pages.title'), href: '/pages' }, { label: t('pages.tab.popups'), href: '/pages?tab=popups' }, { label: detail.name }]}
        linkAs={Link}
        subtitle={
          <span className="pages-status">
            <StatusChip tone={POPUP_STATUS_TONE[detail.status]}>{t(`pages.popupStatus.${detail.status}` as MessageKey)}</StatusChip>
            <span>
              {detail.brand.name} · {t(`pages.language.${detail.language}` as MessageKey)}
            </span>
            {dirty && <span>{t('pages.builder.draftChanges')}</span>}
          </span>
        }
        actions={actions}
      />
      <Tabs
        id="popup"
        label={t('pages.popup.tabs')}
        items={[
          { id: 'content', label: t('pages.popup.tabContent') },
          { id: 'rules', label: t('pages.popup.tabRules') },
          { id: 'results', label: t('pages.popup.tabResults') },
        ]}
        selected={tab}
        onSelect={(id) => setTab(id as Tab)}
      />
      {problems.length > 0 && (
        <SupportBanner
          title={problem?.message ?? ''}
          text={
            <ul className="pages-problems">
              {problems.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          }
        />
      )}
      <TabPanel tabsId="popup" id="content" selected={tab === 'content'}>
        <div className="pages-builder">
          <div className="pages-stack">
            <Card title={t('pages.popup.basics')} titleAs="h2">
              <div className="pages-stack">
                <TextField label={t('pages.list.name')} required value={name} readOnly={readOnly} error={errors.name} maxLength={120} onChange={(event) => (setName(event.target.value), setDirty(true))} />
                <CheckboxField
                  label={t('pages.popup.abEnable')}
                  checked={definition.ab.enabled}
                  disabled={readOnly || detail.winner !== null}
                  onChange={(event) =>
                    change((current) => ({
                      ...current,
                      ab: { ...current.ab, enabled: event.target.checked },
                      variants: { ...current.variants, b: event.target.checked ? (current.variants.b ?? structuredClone(current.variants.a)) : null },
                    }))
                  }
                />
                {definition.ab.enabled && (
                  <TextField
                    label={t('pages.popup.split')}
                    help={t('pages.popup.splitHelp', { b: 100 - definition.ab.split })}
                    type="number"
                    min={10}
                    max={90}
                    dir="ltr"
                    value={String(definition.ab.split)}
                    readOnly={readOnly}
                    error={errors['definition.ab.split']}
                    onChange={(event) => change((current) => ({ ...current, ab: { ...current.ab, split: number(event.target.value) } }))}
                  />
                )}
              </div>
            </Card>
            <Card title={t('pages.popup.content')} titleAs="h2">
              {definition.ab.enabled && (
                <SegmentedControl
                  label={t('pages.popup.variant')}
                  value={shown}
                  options={[
                    { value: 'a', label: t('pages.popup.variantName', { variant: 'A' }) },
                    { value: 'b', label: t('pages.popup.variantName', { variant: 'B' }) },
                  ]}
                  onChange={setVariant}
                />
              )}
              <div className="pages-section">{editVariant(shown)}</div>
            </Card>
          </div>
          <section className="pages-builder-preview" aria-label={t('pages.builder.preview')}>
            <h2 className="pages-subhead">{definition.ab.enabled ? t('pages.popup.previewVariant', { variant: shown.toUpperCase() }) : t('pages.builder.preview')}</h2>
            <div className={`pages-popup-stage pages-popup-${definition.position}`}>{preview ? <PageFrame html={preview} title={t('pages.builder.previewTitle', { name })} width="mobile" /> : <p className="muted">{t('pages.loading')}</p>}</div>
            <p className="muted">{t('pages.popup.previewNote')}</p>
          </section>
        </div>
      </TabPanel>
      <TabPanel tabsId="popup" id="rules" selected={tab === 'rules'}>
        <div className="pages-settings">
          <Card title={t('pages.popup.when')} titleAs="h2">
            <div className="pages-stack">
              <SelectField
                label={t('pages.popups.trigger')}
                value={definition.trigger.kind}
                disabled={readOnly}
                options={(['load', 'time', 'scroll', 'exit'] as const).map((kind) => ({ value: kind, label: t(`pages.trigger.${kind}` as MessageKey) }))}
                onChange={(event) => setTrigger({ kind: event.target.value as Trigger['kind'] })}
              />
              {definition.trigger.kind === 'time' && <TextField label={t('pages.popup.seconds')} type="number" min={0} max={600} dir="ltr" value={String(definition.trigger.seconds)} readOnly={readOnly} error={errors['definition.trigger.seconds']} onChange={(event) => setTrigger({ seconds: number(event.target.value) })} />}
              {definition.trigger.kind === 'scroll' && <TextField label={t('pages.popup.percent')} type="number" min={1} max={100} dir="ltr" value={String(definition.trigger.percent)} readOnly={readOnly} error={errors['definition.trigger.percent']} onChange={(event) => setTrigger({ percent: number(event.target.value) })} />}
              {definition.trigger.kind === 'exit' && <p className="muted">{t('pages.popup.exitHelp')}</p>}
              <SegmentedControl
                label={t('pages.popup.position')}
                value={definition.position}
                options={[
                  { value: 'center', label: t('pages.popup.positionCenter') },
                  { value: 'bottom', label: t('pages.popup.positionBottom') },
                ]}
                onChange={(value) => !readOnly && change((current) => ({ ...current, position: value }))}
              />
            </div>
          </Card>
          <Card title={t('pages.popup.where')} titleAs="h2">
            <p className="muted">{t('pages.popup.whereHelp')}</p>
            <ol className="pages-items">
              {definition.pages.map((rule, index) => (
                <li key={index} className="pages-rule">
                  <SelectField label={t('pages.popup.ruleShow')} value={rule.exclude ? 'hide' : 'show'} disabled={readOnly} options={[{ value: 'show', label: t('pages.popup.show') }, { value: 'hide', label: t('pages.popup.hide') }]} onChange={(event) => setRule(index, { exclude: event.target.value === 'hide' })} />
                  <SelectField label={t('pages.popup.ruleOp')} value={rule.op} disabled={readOnly} options={(['contains', 'equals', 'starts_with'] as const).map((op) => ({ value: op, label: t(`pages.op.${op.replace('_', '-')}` as MessageKey) }))} onChange={(event) => setRule(index, { op: event.target.value as UrlRule['op'] })} />
                  <TextField label={t('pages.popup.ruleValue')} dir="ltr" value={rule.value} readOnly={readOnly} error={errors[`definition.pages.${index}.value`]} onChange={(event) => setRule(index, { value: event.target.value })} />
                  {!readOnly && <IconButton icon="delete" label={t('pages.popup.removeRule')} onClick={() => change((current) => ({ ...current, pages: current.pages.filter((_, at) => at !== index) }))} />}
                </li>
              ))}
            </ol>
            {definition.pages.length === 0 && <p className="muted">{t('pages.popup.everyPage')}</p>}
            {!readOnly && definition.pages.length < 20 && (
              <Button size="sm" icon="add" onClick={() => change((current) => ({ ...current, pages: [...current.pages, { op: 'contains', value: '/', exclude: false }] }))}>
                {t('pages.popup.addRule')}
              </Button>
            )}
          </Card>
          <Card title={t('pages.popup.often')} titleAs="h2">
            <div className="pages-stack">
              <SelectField
                label={t('pages.popup.frequency')}
                value={definition.caps.frequency}
                disabled={readOnly}
                options={(['session', 'day', 'days', 'always'] as const).map((frequency) => ({ value: frequency, label: t(`pages.frequency.${frequency}` as MessageKey) }))}
                onChange={(event) => setCaps({ frequency: event.target.value as Caps['frequency'] })}
              />
              {definition.caps.frequency === 'days' && <TextField label={t('pages.popup.everyDays')} type="number" min={1} max={365} dir="ltr" value={String(definition.caps.everyDays)} readOnly={readOnly} error={errors['definition.caps.everyDays']} onChange={(event) => setCaps({ everyDays: number(event.target.value) })} />}
              <TextField
                label={t('pages.popup.maxPerVisitor')}
                help={t('pages.popup.maxHelp')}
                type="number"
                min={1}
                max={100}
                dir="ltr"
                value={definition.caps.maxPerVisitor === null ? '' : String(definition.caps.maxPerVisitor)}
                readOnly={readOnly}
                error={errors['definition.caps.maxPerVisitor']}
                onChange={(event) => setCaps({ maxPerVisitor: event.target.value === '' ? null : number(event.target.value) })}
              />
              <CheckboxField label={t('pages.popup.stopAfterConversion')} checked={definition.caps.stopAfterConversion} disabled={readOnly} onChange={(event) => setCaps({ stopAfterConversion: event.target.checked })} />
              <p className="muted">{t('pages.popup.capsNote')}</p>
            </div>
          </Card>
          <Card title={t('pages.popup.dates')} titleAs="h2">
            <div className="pages-grid">
              <TextField label={t('pages.popup.startsAt')} help={t('pages.field.utcHelp')} type="datetime-local" dir="ltr" value={toLocalInput(definition.schedule.startsAt)} readOnly={readOnly} error={errors['definition.schedule.startsAt']} onChange={(event) => change((current) => ({ ...current, schedule: { ...current.schedule, startsAt: fromLocalInput(event.target.value) } }))} />
              <TextField label={t('pages.popup.endsAt')} help={t('pages.field.utcHelp')} type="datetime-local" dir="ltr" value={toLocalInput(definition.schedule.endsAt)} readOnly={readOnly} error={errors['definition.schedule.endsAt']} onChange={(event) => change((current) => ({ ...current, schedule: { ...current.schedule, endsAt: fromLocalInput(event.target.value) } }))} />
            </div>
          </Card>
          <Card title={t('pages.popup.install')} titleAs="h2">
            <p className="muted">{t('pages.popup.installHelp')}</p>
            <CopyField label={t('pages.popup.scriptLine')} value={detail.script} />
          </Card>
          {props.canEdit && detail.status !== 'archived' && (
            <Card title={t('pages.popup.archiveTitle')} titleAs="h2">
              <p className="muted">{t('pages.popup.archiveHelp')}</p>
              <Button icon="delete" onClick={() => setArchiving(true)}>
                {t('pages.popup.archive')}
              </Button>
            </Card>
          )}
        </div>
      </TabPanel>
      <TabPanel tabsId="popup" id="results" selected={tab === 'results'}>
        <p className="muted pages-note">{t('pages.popup.resultsHelp')}</p>
        <DataGrid
          label={t('pages.popup.tabResults')}
          rows={detail.results}
          rowKey={(row) => row.variant}
          columns={[
            {
              id: 'variant',
              header: t('pages.popup.variant'),
              value: (row) => row.variant,
              render: (row) => (
                <span className="pages-status">
                  {t('pages.popup.variantName', { variant: row.variant.toUpperCase() })}
                  {detail.winner === row.variant && <StatusChip tone="success">{t('pages.popup.winner')}</StatusChip>}
                </span>
              ),
              mobile: 'title',
            },
            { id: 'views', header: t('pages.popups.shown'), value: (row) => row.views, align: 'end', mobile: true },
            { id: 'conversions', header: t('pages.list.conversions'), value: (row) => row.conversions, align: 'end', mobile: true },
            { id: 'rate', header: t('pages.list.rate'), value: (row) => `${row.rate}%`, align: 'end', mobile: true },
            {
              id: 'pick',
              header: t('pages.versions.actions'),
              value: () => '',
              render: (row) =>
                !readOnly && detail.ab && detail.winner !== row.variant ? (
                  <Button size="sm" icon="star" loading={busy === `winner:${row.variant}`} onClick={() => void pickWinner(row.variant)}>
                    {t('pages.popup.pickWinner')}
                  </Button>
                ) : null,
            },
          ]}
        />
        {detail.winner && (
          <p className="muted pages-note">
            {t('pages.popup.winnerBy', { variant: detail.winner.toUpperCase(), name: detail.winnerBy ?? '', at: detail.winnerAt ? formatDateTime(t, detail.winnerAt, props.timeZone) : '' })}{' '}
            {!readOnly && (
              <Button size="sm" variant="link" onClick={() => void pickWinner(null)}>
                {t('pages.popup.clearWinner')}
              </Button>
            )}
          </p>
        )}
        {!detail.ab && <p className="muted pages-note">{t('pages.popup.noAb')}</p>}
      </TabPanel>
      <ConfirmDialog open={archiving} title={t('pages.popup.archiveTitle')} description={t('pages.popup.archiveHelp')} confirmLabel={t('pages.popup.archive')} busy={busy === 'archived'} onCancel={() => setArchiving(false)} onConfirm={() => void setStatus('archived')} />
    </>
  );
}
