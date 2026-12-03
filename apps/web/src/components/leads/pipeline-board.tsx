'use client';

import { Button, buttonClass, ErrorState, FilterSelect, Modal, PageHeader, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type Action, cardActions, type Column, dropAction, type LeadBoard, type LeadItem, ltrText, needsReason, type PipelineSettings, keyPart } from '@/lib/leads';
import { SlaTimer, useSourceLabel } from './lead-bits';

/**
 * M08-05: the pipeline board. A column per stage and sales status (New, MQL, SQL, Accepted, Won,
 * Lost, Rejected); drag a card or use its buttons to move it (the API checks every move; reject
 * and lost ask for a reason); filters by brand, owner and source. Leads that live in WHIN-CRM
 * take their sales status from the CRM (WD-68), so they can only be handed off here.
 */
export function PipelineBoard(props: { initial: LeadBoard; settings: PipelineSettings }) {
  const { t } = useI18n();
  const toast = useToast();
  const sourceLabel = useSourceLabel();
  const [board, setBoard] = useState(props.initial);
  const [filters, setFilters] = useState({ brandId: '', ownerId: '', source: '' });
  const [failed, setFailed] = useState(false);
  const [dragging, setDragging] = useState<LeadItem | null>(null);
  const [over, setOver] = useState<Column | null>(null);
  const [asking, setAsking] = useState<{ lead: LeadItem; action: Action } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const first = useRef(true);

  const load = useCallback(async (next: typeof filters) => {
    const params = new URLSearchParams(Object.entries(next).filter(([, value]) => value));
    const result = await api<LeadBoard>(`/v1/leads/board${params.size ? `?${params}` : ''}`);
    setFailed(!result.ok);
    if (result.ok) setBoard(result.data);
  }, []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void load(filters);
  }, [filters, load]);

  async function move(lead: LeadItem, action: Action, why: string | null) {
    if (needsReason(action) && !why) {
      setReason('');
      setAsking({ lead, action });
      return;
    }
    setBusy(true);
    const result = await api(`/v1/leads/${lead.id}/move`, { method: 'POST', body: { action, ...(why ? { reason: why } : {}) } });
    setBusy(false);
    setAsking(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('leads.failed') });
      return;
    }
    toast.show({ tone: 'success', message: t('leads.moved', { name: ltrText(lead.contact?.name || lead.title), action: t(`leads.action.${keyPart(action)}` as MessageKey) }) });
    await load(filters);
  }

  function drop(column: Column) {
    setOver(null);
    const lead = dragging;
    setDragging(null);
    if (!lead || lead.column === column) return;
    const action = dropAction(lead.column, column, lead.system);
    if (!action) {
      toast.show({ tone: 'warning', message: lead.system === 'crm' ? t('leads.board.crmOwned') : t('leads.board.cannotMove') });
      return;
    }
    void move(lead, action, null);
  }

  const people = props.settings.members.map((member) => ({ value: member.id, label: member.name }));

  return (
    <div className="leads-page">
      <PageHeader
        title={t('leads.board.title')}
        subtitle={t('leads.board.subtitle')}
        breadcrumbs={[{ label: t('leads.title'), href: '/leads' }, { label: t('leads.board.title') }]}
        actions={
          <Link className={buttonClass()} href="/leads">
            {t('leads.board.list')}
          </Link>
        }
      />
      <div className="leads-board-filters">
        <FilterSelect label={t('leads.filter.brand')} placeholder={t('leads.filter.anyBrand')} value={filters.brandId} options={props.settings.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setFilters({ ...filters, brandId: event.target.value })} />
        <FilterSelect label={t('leads.filter.owner')} placeholder={t('leads.filter.anyOwner')} value={filters.ownerId} options={[{ value: 'me', label: t('leads.filter.me') }, ...people]} onChange={(event) => setFilters({ ...filters, ownerId: event.target.value })} />
        <FilterSelect label={t('leads.filter.source')} placeholder={t('leads.filter.anySource')} value={filters.source} options={props.settings.sources.map((source) => ({ value: source, label: sourceLabel(source) }))} onChange={(event) => setFilters({ ...filters, source: event.target.value })} />
      </div>
      {board.masked && <p className="muted">{t('leads.masked')}</p>}
      {failed ? (
        <ErrorState title={t('leads.failed')} />
      ) : (
        <div className="leads-board" role="list" aria-label={t('leads.board.title')}>
          {board.order.map((column) => (
            <section
              key={column}
              role="listitem"
              className="leads-board-column"
              data-column={column}
              data-over={over === column || undefined}
              aria-label={t(`leads.column.${keyPart(column)}` as MessageKey)}
              onDragOver={(event) => {
                if (!board.canEdit || !dragging) return;
                event.preventDefault();
                setOver(column);
              }}
              onDragLeave={() => setOver((current) => (current === column ? null : current))}
              onDrop={(event) => {
                event.preventDefault();
                drop(column);
              }}
            >
              <header className="leads-board-head">
                <h2>{t(`leads.column.${keyPart(column)}` as MessageKey)}</h2>
                <span className="badge">{board.totals[column] > 50 ? '50+' : board.totals[column]}</span>
              </header>
              {board.columns[column].length === 0 ? (
                <p className="muted leads-board-empty">{t('leads.board.empty')}</p>
              ) : (
                <ul className="leads-board-cards">
                  {board.columns[column].map((lead) => (
                    <li
                      key={lead.id}
                      className="leads-card"
                      draggable={board.canEdit}
                      onDragStart={(event) => {
                        event.dataTransfer.setData('text/plain', lead.id);
                        setDragging(lead);
                      }}
                      onDragEnd={() => setDragging(null)}
                    >
                      <div className="leads-card-top">
                        <Link href={`/leads/${lead.id}`}>
                          <bdi>{lead.contact?.name || lead.title}</bdi>
                        </Link>
                        <span className="leads-card-score" title={t('leads.col.score')}>
                          {lead.score}
                        </span>
                      </div>
                      <div className="muted leads-card-meta">
                        {lead.brand.name} · {sourceLabel(lead.source)}
                        {lead.system === 'crm' && ` · ${t('leads.crm.short')}`}
                      </div>
                      <div className="leads-card-meta">{lead.owner?.name ?? t('leads.unassigned')}</div>
                      {(column === 'new' || column === 'mql' || column === 'sql' || column === 'accepted') && <SlaTimer sla={lead.sla} />}
                      {lead.reason && <div className="muted">{t('leads.reason', { reason: lead.reason })}</div>}
                      {board.canEdit && cardActions(lead).length > 0 && (
                        <div className="leads-card-actions">
                          {cardActions(lead).map((action) => (
                            <Button key={action} size="sm" disabled={busy} onClick={() => void move(lead, action, null)}>
                              {t(`leads.action.${keyPart(action)}` as MessageKey)}
                            </Button>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
      <Modal
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={asking ? t(`leads.action.${keyPart(asking.action)}` as MessageKey) : ''}
        footer={
          <>
            <Button onClick={() => setAsking(null)}>{t('leads.cancel')}</Button>
            <Button variant="primary" loading={busy} disabled={!reason.trim()} onClick={() => asking && void move(asking.lead, asking.action, reason.trim())}>
              {asking ? t(`leads.action.${keyPart(asking.action)}` as MessageKey) : ''}
            </Button>
          </>
        }
      >
        <TextField label={t('leads.reasonLabel')} required value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
      </Modal>
    </div>
  );
}
