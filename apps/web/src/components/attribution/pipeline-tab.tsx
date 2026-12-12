'use client';

import { Button, Card, DataGrid, EmptyState, type GridColumn, KpiCard, KpiStrip, Modal, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatMoney } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { Opportunity, OpportunityList, PipelineReport, PipelineSum } from '@/lib/attribution';
import type { MeasureProps } from './measure-home';

const OUTCOME_TONES = { open: 'info', won: 'success', lost: 'neutral' } as const;
type Draft = { name: string; leadId: string; accountId: string; amount: string; stage: string };

/**
 * M28-04: the full funnel down to B2B opportunities. Opportunities are kept here (added from a lead,
 * or read from WHIN-CRM when it is linked); the pipeline report shows them by account and by campaign,
 * sourced and influenced.
 */
export function PipelineTab(props: MeasureProps) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [list, setList] = useState<OpportunityList | null>(null);
  const [report, setReport] = useState<PipelineReport | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);

  const load = useCallback(async () => {
    const [opportunities, pipeline] = await Promise.all([api<OpportunityList>('/v1/attribution/opportunities'), api<PipelineReport>('/v1/attribution/pipeline')]);
    if (!opportunities.ok) return setFailed(opportunities.problem.message);
    if (!pipeline.ok) return setFailed(pipeline.problem.message);
    setFailed(null);
    setList(opportunities.data);
    setReport(pipeline.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <EmptyState title={t('attribution.pipe.failed')} text={failed} />;
  if (!list || !report) return <p className="muted">{t('analytics.loading')}</p>;
  const errors = fieldErrors(problem);
  const money = (value: string | null, currency = report.currency) => (value === null ? '–' : formatMoney(value, currency, props.grouping));

  async function save() {
    if (!draft) return;
    setBusy(true);
    const result = await api<Opportunity>('/v1/attribution/opportunities', {
      method: 'POST',
      body: { name: draft.name, leadId: draft.leadId || null, accountId: draft.accountId || null, amount: draft.amount.trim() === '' ? 0 : draft.amount.replace(/[ ,]/g, ''), stage: draft.stage || null },
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('attribution.pipe.saved') });
    setDraft(null);
    await load();
  }

  async function change(row: Opportunity, body: Record<string, unknown> | null) {
    setBusy(true);
    const result = await api<unknown>(`/v1/attribution/opportunities/${row.id}`, body ? { method: 'PATCH', body } : { method: 'DELETE' });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t(body ? 'attribution.pipe.changed' : 'attribution.pipe.deleted') });
    await load();
  }

  async function sync() {
    setBusy(true);
    const result = await api<{ read: number; created: number; updated: number; skipped: number }>('/v1/attribution/opportunities/sync', { method: 'POST' });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    toast.show({ tone: 'success', message: t('attribution.pipe.synced', { read: number(result.data.read), created: number(result.data.created), updated: number(result.data.updated), skipped: number(result.data.skipped) }) });
    await load();
  }

  const outcome = (value: Opportunity['outcome']) => <StatusChip tone={OUTCOME_TONES[value]}>{t(`attribution.pipe.outcome.${value}` as MessageKey)}</StatusChip>;
  const columns: GridColumn<Opportunity>[] = [
    { id: 'name', header: t('attribution.pipe.col.name'), value: (row) => row.name, mobile: 'title', pinned: true },
    { id: 'account', header: t('attribution.pipe.col.account'), value: (row) => row.accountName ?? '', render: (row) => row.accountName ?? '–' },
    { id: 'person', header: t('attribution.pipe.col.person'), value: (row) => row.contactName ?? '', render: (row) => row.contactName ?? '–', desktopOnly: true },
    { id: 'outcome', header: t('attribution.pipe.col.outcome'), value: (row) => row.outcome, render: (row) => outcome(row.outcome), mobile: 'subtitle' },
    { id: 'stage', header: t('attribution.pipe.col.stage'), value: (row) => row.stage ?? '', render: (row) => row.stage ?? '–', desktopOnly: true },
    { id: 'amount', header: t('attribution.pipe.col.amount'), value: (row) => Number(row.amount ?? -1), render: (row) => <bdi className="ltr">{money(row.amount, row.currency)}</bdi>, align: 'end' },
    { id: 'origin', header: t('attribution.pipe.col.origin'), value: (row) => row.origin, render: (row) => t(`attribution.pipe.origin.${row.origin}` as MessageKey), desktopOnly: true },
  ];
  const actions = (row: Opportunity) =>
    list.canEdit && row.origin === 'hand'
      ? [
          ...(row.outcome !== 'won' ? [{ id: 'won', label: t('attribution.pipe.markWon'), onSelect: () => void change(row, { outcome: 'won' }) }] : []),
          ...(row.outcome !== 'lost' ? [{ id: 'lost', label: t('attribution.pipe.markLost'), onSelect: () => void change(row, { outcome: 'lost' }) }] : []),
          ...(row.outcome !== 'open' ? [{ id: 'open', label: t('attribution.pipe.reopen'), onSelect: () => void change(row, { outcome: 'open' }) }] : []),
          { id: 'delete', label: t('attribution.pipe.delete'), danger: true, onSelect: () => void change(row, null) },
        ]
      : [];

  type SumRow = PipelineSum & { id: string; label: string };
  const sumColumns = (first: string): GridColumn<SumRow>[] => [
    { id: 'label', header: first, value: (row) => row.label, mobile: 'title', pinned: true },
    { id: 'count', header: t('attribution.pipe.col.count'), value: (row) => row.count, render: (row) => <span className="ltr">{number(row.count)}</span>, align: 'end' },
    { id: 'open', header: t('attribution.pipe.col.openAmount'), value: (row) => Number(row.openAmount ?? 0), render: (row) => <bdi className="ltr">{money(row.openAmount)}</bdi>, align: 'end', mobile: 'subtitle' },
    { id: 'won', header: t('attribution.pipe.col.wonAmount'), value: (row) => Number(row.wonAmount ?? 0), render: (row) => <bdi className="ltr">{money(row.wonAmount)}</bdi>, align: 'end', mobile: true },
    { id: 'rate', header: t('attribution.pipe.col.winRate'), value: (row) => Number(row.winRate ?? -1), render: (row) => <span className="ltr">{row.winRate === null ? '–' : `${row.winRate}%`}</span>, align: 'end', desktopOnly: true },
  ];
  type CampaignRow = PipelineReport['campaigns'][number] & { id: string };
  const campaignColumns: GridColumn<CampaignRow>[] = [
    { id: 'name', header: t('attribution.pipe.col.campaign'), value: (row) => row.campaignName ?? '', mobile: 'title', pinned: true },
    { id: 'sourced', header: t('attribution.pipe.col.sourced'), value: (row) => row.sourced.count, render: (row) => <span className="ltr">{number(row.sourced.count)}</span>, align: 'end' },
    { id: 'sourcedAmount', header: t('attribution.pipe.col.sourcedAmount'), value: (row) => Number(row.sourced.wonAmount ?? 0) + Number(row.sourced.openAmount ?? 0), render: (row) => <bdi className="ltr">{money(row.sourced.openAmount === null ? null : (Number(row.sourced.openAmount) + Number(row.sourced.wonAmount)).toFixed(2))}</bdi>, align: 'end', mobile: 'subtitle' },
    { id: 'influenced', header: t('attribution.pipe.col.influenced'), value: (row) => row.influenced.count, render: (row) => <span className="ltr">{number(row.influenced.count)}</span>, align: 'end' },
    { id: 'influencedAmount', header: t('attribution.pipe.col.influencedAmount'), value: (row) => Number(row.influenced.wonAmount ?? 0) + Number(row.influenced.openAmount ?? 0), render: (row) => <bdi className="ltr">{money(row.influenced.openAmount === null ? null : (Number(row.influenced.openAmount) + Number(row.influenced.wonAmount)).toFixed(2))}</bdi>, align: 'end', mobile: true },
  ];

  return (
    <div className="analytics-page">
      <Card title={t('attribution.pipe.title')} titleAs="h2">
        <p className="muted">{t('attribution.pipe.help', { days: report.influenceDays, from: report.from, to: report.to })}</p>
        <KpiStrip label={t('attribution.pipe.title')}>
          <KpiCard label={t('attribution.pipe.kpi.open')} value={<span className="ltr">{number(report.totals.open)}</span>} unit={money(report.totals.openAmount)} />
          <KpiCard label={t('attribution.pipe.kpi.won')} value={<span className="ltr">{number(report.totals.won)}</span>} unit={money(report.totals.wonAmount)} />
          <KpiCard label={t('attribution.pipe.kpi.lost')} value={<span className="ltr">{number(report.totals.lost)}</span>} />
          <KpiCard label={t('attribution.pipe.kpi.winRate')} value={<span className="ltr">{report.totals.winRate === null ? '–' : `${report.totals.winRate}%`}</span>} />
        </KpiStrip>
      </Card>

      {report.totals.count > 0 && (
        <>
          <Card title={t('attribution.pipe.byAccount')} titleAs="h2">
            <DataGrid label={t('attribution.pipe.byAccount')} columns={sumColumns(t('attribution.pipe.col.account'))} rows={report.accounts.map((row) => ({ ...row, id: row.accountId ?? 'none', label: row.accountName ?? t('attribution.pipe.noAccount') }))} rowKey={(row) => row.id} />
          </Card>
          <Card title={t('attribution.pipe.byCampaign')} titleAs="h2">
            <p className="muted">{t('attribution.pipe.byCampaignHelp', { days: report.influenceDays })}</p>
            {report.campaigns.length === 0 ? <p className="muted">{t('attribution.pipe.noCampaigns')}</p> : <DataGrid label={t('attribution.pipe.byCampaign')} columns={campaignColumns} rows={report.campaigns.map((row) => ({ ...row, id: row.campaignId }))} rowKey={(row) => row.id} />}
          </Card>
        </>
      )}

      <Card
        title={t('attribution.pipe.opportunities')}
        titleAs="h2"
        actions={
          <>
            {list.canSync && list.crmConnected && (
              <Button variant="outline" loading={busy} onClick={() => void sync()}>
                {t('attribution.pipe.sync')}
              </Button>
            )}
            {list.canEdit && (
              <Button
                variant="primary"
                onClick={() => {
                  setProblem(null);
                  setDraft({ name: '', leadId: '', accountId: '', amount: '', stage: '' });
                }}
              >
                {t('attribution.pipe.add')}
              </Button>
            )}
          </>
        }
      >
        <p className="muted">{list.crmConnected ? t('attribution.pipe.crmOn') : t('attribution.pipe.crmOff')}</p>
        {list.items.length === 0 ? <EmptyState title={t('attribution.pipe.none')} text={t('attribution.pipe.noneHelp')} /> : <DataGrid label={t('attribution.pipe.opportunities')} columns={columns} rows={list.items} rowKey={(row) => row.id} rowActions={actions} />}
      </Card>

      {draft && (
        <Modal
          open
          title={t('attribution.pipe.addTitle')}
          onClose={() => setDraft(null)}
          footer={
            <>
              <Button variant="outline" onClick={() => setDraft(null)}>
                {t('ui.cancel')}
              </Button>
              <Button variant="primary" loading={busy} onClick={() => void save()}>
                {t('attribution.pipe.add')}
              </Button>
            </>
          }
        >
          <div className="analytics-grid">
            <TextField label={t('attribution.pipe.col.name')} value={draft.name} error={errors.name} maxLength={200} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            <SelectField
              label={t('attribution.pipe.lead')}
              value={draft.leadId}
              error={errors.leadId}
              options={[{ value: '', label: t('attribution.pipe.noLead') }, ...list.options.leads.map((lead) => ({ value: lead.id, label: lead.contactName ? `${lead.title} · ${lead.contactName}` : lead.title }))]}
              onChange={(event) => setDraft({ ...draft, leadId: event.target.value })}
            />
            <SelectField
              label={t('attribution.pipe.col.account')}
              value={draft.accountId}
              error={errors.accountId}
              help={t('attribution.pipe.accountHelp')}
              options={[{ value: '', label: t('attribution.pipe.accountAuto') }, ...list.options.accounts.map((account) => ({ value: account.id, label: account.name }))]}
              onChange={(event) => setDraft({ ...draft, accountId: event.target.value })}
            />
            <TextField label={t('attribution.pipe.amountIn', { currency: list.currency })} inputMode="decimal" dir="ltr" value={draft.amount} error={errors.amount} onChange={(event) => setDraft({ ...draft, amount: event.target.value })} />
            <TextField label={t('attribution.pipe.col.stage')} value={draft.stage} error={errors.stage} maxLength={60} onChange={(event) => setDraft({ ...draft, stage: event.target.value })} />
          </div>
        </Modal>
      )}
    </div>
  );
}
