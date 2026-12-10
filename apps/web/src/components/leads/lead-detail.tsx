'use client';

import { Amount, Button, Card, FactList, HistoryList, Modal, PageHeader, SelectField, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { amountDigits, formatMoney } from '@/i18n/format';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type Action, CONTACT_KINDS, type LeadDetail as Lead, ltrText, needsReason, PHONE_LIKE, REPLY_TONE, type TimelineEvent, keyPart } from '@/lib/leads';
import { AdCard, ColumnChip, SiteCard, SlaTimer, useSourceLabel } from './lead-bits';
import { QualifyingRunCard } from './qualifying-flow';
import { QualityPanel } from './quality-bits';

const CRM_STATUSES = ['accepted', 'rejected', 'won', 'lost'] as const;
const REPLY_REASONS = ['lead_no_contact', 'lead_no_basis', 'lead_no_channel', 'lead_no_template', 'lead_auto_reply_not_allowed', 'email_no_domain'];

/**
 * M08-05: one lead. Where it is in the pipeline and what it can do next (hand to sales, accept,
 * reject, won, lost), its owner, the SLA timer and "Log contact", the automatic reply's result,
 * WHIN-CRM's status when linked, the Lead agent's summary of interest and activity (AI chip, on
 * demand, in the reader's language), what the source said, and the timeline.
 */
export function LeadDetailView(props: { lead: Lead; members: { id: string; name: string }[]; canAi: boolean; canSend: boolean; timeZone: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const sourceLabel = useSourceLabel();
  const [lead, setLead] = useState(props.lead);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<Action | null>(null);
  const [reason, setReason] = useState('');
  const [contactOpen, setContactOpen] = useState(false);
  const [kind, setKind] = useState<string>('call');
  const [note, setNote] = useState('');
  const [summary, setSummary] = useState(lead.summary);
  const [summaryProblem, setSummaryProblem] = useState<string | null>(null);
  const [wonOpen, setWonOpen] = useState<'move' | 'edit' | null>(null);
  const [wonDraft, setWonDraft] = useState({ amount: '', currency: '' });

  async function call(key: string, path: string, body: unknown = {}, done?: string) {
    setBusy(key);
    const result = await api<Lead>(path, { method: 'POST', body });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('leads.failed') });
      return false;
    }
    setLead(result.data);
    if (done) toast.show({ tone: 'success', message: done });
    return true;
  }

  /** M08-10: Won asks for the deal's amount (optional; it feeds Cost per lead & ROI). */
  function askWon(mode: 'move' | 'edit') {
    setWonDraft({ amount: lead.won?.amount ?? '', currency: lead.won?.currency ?? lead.companyCurrency ?? '' });
    setWonOpen(mode);
  }

  async function saveWon() {
    const money = wonDraft.amount.trim() ? { amount: wonDraft.amount.trim(), currency: wonDraft.currency.trim().toUpperCase() } : {};
    const ok =
      wonOpen === 'edit'
        ? await call('won-amount', `/v1/leads/${lead.id}/won-amount`, money, t('leads.won.saved'))
        : await call('won', `/v1/leads/${lead.id}/move`, { action: 'won', ...money }, t('leads.movedOne', { action: t('leads.action.won') }));
    if (ok) setWonOpen(null);
  }

  async function move(action: Action, why: string | null) {
    if (action === 'won' && wonOpen === null) {
      askWon('move');
      return;
    }
    if (needsReason(action) && !why) {
      setReason('');
      setAsking(action);
      return;
    }
    if (await call(action, `/v1/leads/${lead.id}/move`, { action, ...(why ? { reason: why } : {}) }, t('leads.movedOne', { action: t(`leads.action.${keyPart(action)}` as MessageKey) }))) setAsking(null);
  }

  async function summarise(refresh: boolean) {
    setBusy('summary');
    setSummaryProblem(null);
    const result = await api<{ text: string; at: string; cached: boolean }>(`/v1/leads/${lead.id}/summary`, { method: 'POST', body: { language: locale, refresh } });
    setBusy(null);
    if (!result.ok) {
      setSummaryProblem(result.problem.message || t('leads.failed'));
      return;
    }
    setSummary({ text: result.data.text, at: result.data.at });
  }

  // A name that is a phone number keeps its "+" at the start in Arabic (left-to-right isolate).
  const name = ltrText(lead.contact?.name || lead.title);
  const reply = lead.autoReply;
  const chipLabels = { level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why') };

  const eventText = (event: TimelineEvent) => {
    const data = event.data as Record<string, string | number | undefined>;
    const values: Record<string, string | number> = {
      source: data.source ? sourceLabel(String(data.source)) : '',
      owner: String(data.owner ?? ''),
      reason: String(data.reason ?? ''),
      to: data.to ? t(`leads.column.${keyPart(String(data.to))}` as MessageKey) : '',
      kind: data.kind ? t(`leads.contactKind.${keyPart(String(data.kind))}` as MessageKey) : '',
      status: data.status ? t(`leads.crmStatus.${keyPart(String(data.status))}` as MessageKey) : '',
      hours: data.hours ?? '',
      channel: data.channel ? t(`leads.channel.${keyPart(String(data.channel))}` as MessageKey) : '',
    };
    if (event.type === 'qualifying') values.status = data.status ? t(`leads.qualifying.event.${keyPart(String(data.status))}` as MessageKey) : '';
    if (event.type === 'won_amount') values.amount = data.amount && data.currency ? formatMoney(String(data.amount), String(data.currency), 'international') : t('leads.won.none');
    if (event.type === 'auto_reply') values.status = data.status ? t(`leads.reply.${keyPart(String(data.status))}` as MessageKey) : '';
    const text = t(`leads.event.${keyPart(event.type)}` as MessageKey, values);
    return data.reason && event.type !== 'reject' && event.type !== 'lost' && event.type !== 'crm_status' ? `${text} — ${data.reason}` : text;
  };

  return (
    <div className="leads-page">
      <PageHeader
        title={name}
        breadcrumbs={[{ label: t('leads.title'), href: '/leads' }, { label: name }]}
        subtitle={
          <span className="lead-head-chips">
            <ColumnChip column={lead.column} />
            <span className="muted">
              {lead.brand.name} · {sourceLabel(lead.source)}
            </span>
          </span>
        }
        actions={
          lead.canEdit && (
            <>
              {lead.actions.map((action) => (
                <Button key={action} variant={action === 'hand_off' || action === 'accept' || action === 'won' ? 'primary' : 'outline'} loading={busy === action} onClick={() => void move(action, null)}>
                  {t(`leads.action.${keyPart(action)}` as MessageKey)}
                </Button>
              ))}
            </>
          )
        }
      />
      {lead.masked && <p className="muted">{t('leads.masked')}</p>}
      <div className="lead-detail">
        <div className="lead-detail-main">
          <Card title={t('leads.detail.summaryTitle')} icon="ai">
            {summary ? (
              <AiChip title={t('leads.detail.summaryChip')} reasons={[t('leads.detail.summaryWhy')]} labels={chipLabels}>
                <p>{summary.text}</p>
                <p className="muted">{t('leads.detail.summaryAt', { at: formatDateTime(t, summary.at, props.timeZone) })}</p>
              </AiChip>
            ) : (
              <p className="muted">{t('leads.detail.summaryNone')}</p>
            )}
            {props.canAi && (
              <Button icon="ai" loading={busy === 'summary'} onClick={() => void summarise(Boolean(summary))}>
                {summary ? t('leads.detail.summaryRefresh') : t('leads.detail.summaryAsk')}
              </Button>
            )}
            {summaryProblem && (
              <p className="field-error" role="alert">
                {summaryProblem}
              </p>
            )}
          </Card>
          <Card title={t('leads.detail.interest')}>
            <FactList
              facts={[
                { id: 'need', label: t('leads.field.need'), value: lead.details.need },
                { id: 'budget', label: t('leads.field.budget'), value: lead.details.budget },
                { id: 'urgency', label: t('leads.field.urgency'), value: lead.details.urgency },
                { id: 'message', label: t('leads.field.message'), value: lead.details.message },
                { id: 'campaign', label: t('leads.col.campaign'), value: lead.campaign?.name },
                { id: 'utm', label: t('leads.detail.utm'), value: Object.entries(lead.utm ?? {}).map(([key, value]) => `${key}=${value}`).join(' · '), ltr: true },
              ]}
            />
          </Card>
          {lead.ad && (lead.ad.kind === 'site' ? <SiteCard ad={lead.ad} /> : <AdCard ad={lead.ad} />)}
          {lead.column === 'won' && (
            <Card title={t('leads.won.title')}>
              <p>{lead.won ? <Amount value={amountDigits(lead.won.amount, lead.won.currency, 'international')} currency={lead.won.currency} /> : t('leads.won.none')}</p>
              <p className="muted">{t('leads.won.help')}</p>
              {lead.canEdit && (
                <Button size="sm" icon="edit" onClick={() => askWon('edit')}>
                  {lead.won ? t('leads.won.edit') : t('leads.won.add')}
                </Button>
              )}
            </Card>
          )}
          <Card title={t('leads.detail.timeline')}>
            {lead.timeline.length ? (
              <HistoryList label={t('leads.detail.timeline')} entries={lead.timeline.map((event) => ({ id: event.id, who: event.by ?? t('leads.system'), what: eventText(event), when: formatDateTime(t, event.at, props.timeZone), comment: typeof event.data.note === 'string' ? event.data.note : undefined }))} />
            ) : (
              <p className="muted">{t('leads.detail.noTimeline')}</p>
            )}
          </Card>
        </div>
        <div className="lead-detail-side">
          <Card title={t('quality.title')}>
            <QualityPanel quality={lead.quality} canEdit={lead.canEdit} busy={busy === 'quality'} timeZone={props.timeZone} onCheck={() => void call('quality', `/v1/leads/${lead.id}/quality`, {}, t('quality.checked'))} />
          </Card>
          <Card title={t('leads.detail.contact')}>
            <FactList
              facts={[
                { id: 'name', label: t('leads.field.name'), value: lead.contact?.name, ltr: PHONE_LIKE.test(lead.contact?.name ?? '') },
                { id: 'email', label: t('leads.field.email'), value: lead.contact?.email, ltr: true },
                { id: 'phone', label: t('leads.field.phone'), value: lead.contact?.phone, ltr: true },
                { id: 'city', label: t('leads.field.city'), value: lead.contact?.city },
                { id: 'basis', label: t('leads.detail.basis'), value: t(`leads.basis.${keyPart(lead.consentBasis)}` as MessageKey) },
                { id: 'score', label: t('leads.col.score'), value: lead.score },
              ]}
            />
            {lead.contact?.id && <Link href={`/audience/${lead.contact.id}`}>{t('leads.detail.openContact')}</Link>}
          </Card>
          <Card title={t('leads.detail.ownerSla')}>
            <SelectField
              label={t('leads.col.owner')}
              value={lead.owner?.id ?? ''}
              disabled={!lead.canEdit || busy === 'assign'}
              options={[{ value: '', label: t('leads.unassigned'), disabled: true }, ...props.members.map((member) => ({ value: member.id, label: member.name }))]}
              onChange={(event) => void call('assign', `/v1/leads/${lead.id}/assign`, { ownerId: event.target.value }, t('leads.assignedOne'))}
            />
            <div className="lead-sla-row">
              <span>{t('leads.col.sla')}</span>
              <SlaTimer sla={lead.sla} />
            </div>
            {lead.sla.dueAt && <p className="muted">{t('leads.detail.dueAt', { at: formatDateTime(t, lead.sla.dueAt, props.timeZone) })}</p>}
            {lead.contactedAt && <p className="muted">{t('leads.detail.contactedAt', { at: formatDateTime(t, lead.contactedAt, props.timeZone) })}</p>}
            {lead.canEdit && lead.sla.state !== 'none' && (
              <Button icon="phone" onClick={() => setContactOpen(true)}>
                {t('leads.detail.logContact')}
              </Button>
            )}
          </Card>
          <Card title={t('leads.detail.autoReply')}>
            {reply ? (
              <>
                <StatusChip tone={REPLY_TONE[reply.status] ?? 'neutral'}>{t(`leads.reply.${keyPart(reply.status)}` as MessageKey)}</StatusChip>
                <FactList
                  facts={[
                    { id: 'channel', label: t('leads.detail.channel'), value: reply.channel ? t(`leads.channel.${keyPart(reply.channel)}` as MessageKey) : null },
                    { id: 'template', label: t('leads.detail.template'), value: reply.template },
                    { id: 'at', label: t('leads.detail.when'), value: reply.at ? formatDateTime(t, reply.at, props.timeZone) : null },
                  ]}
                />
                {reply.reasons.length > 0 && (
                  <ul className="leads-problems">
                    {reply.reasons.map((item, index) => (
                      <li key={index}>{item.message ?? (REPLY_REASONS.includes(item.code) ? t(`leads.replyReason.${keyPart(item.code)}` as MessageKey) : item.code)}</li>
                    ))}
                  </ul>
                )}
                {props.canSend && lead.canEdit && reply.status !== 'sent' && reply.status !== 'sending' && (
                  <Button loading={busy === 'reply'} onClick={() => void call('reply', `/v1/leads/${lead.id}/auto-reply`, {}, t('leads.detail.replyTried'))}>
                    {t('leads.detail.replyNow')}
                  </Button>
                )}
              </>
            ) : (
              <p className="muted">{t('leads.detail.noReply')}</p>
            )}
          </Card>
          <QualifyingRunCard leadId={lead.id} />
          <Card title={t('leads.detail.crm')}>
            {lead.system === 'crm' && lead.crm ? (
              <>
                <FactList
                  facts={[
                    { id: 'id', label: t('leads.detail.crmId'), value: lead.crm.id, ltr: true },
                    { id: 'status', label: t('leads.detail.crmStatus'), value: lead.crm.status ? t(`leads.crmStatus.${keyPart(lead.crm.status)}` as MessageKey) : null },
                    { id: 'synced', label: t('leads.detail.crmSynced'), value: lead.crm.syncedAt ? formatDateTime(t, lead.crm.syncedAt, props.timeZone) : t('leads.detail.crmWaiting') },
                  ]}
                />
                <p className="muted">{t('leads.detail.crmWins')}</p>
                {lead.crmLink.mock && lead.canEdit && (
                  <div className="leads-crm-mock">
                    <p className="muted">{t('leads.detail.crmMock')}</p>
                    {CRM_STATUSES.map((status) => (
                      <Button key={status} size="sm" loading={busy === `crm-${status}`} onClick={() => void call(`crm-${status}`, `/v1/leads/${lead.id}/crm-mock-status`, { status, ...(status === 'rejected' || status === 'lost' ? { reason: t('leads.detail.crmMockReason') } : {}) })}>
                        {t(`leads.crmStatus.${keyPart(status)}` as MessageKey)}
                      </Button>
                    ))}
                  </div>
                )}
              </>
            ) : lead.crm?.error ? (
              <>
                <StatusChip tone="error">{t('leads.detail.crmFailed')}</StatusChip>
                {lead.canEdit && (
                  <Button loading={busy === 'crm-retry'} onClick={() => void call('crm-retry', `/v1/leads/${lead.id}/crm-retry`)}>
                    {t('leads.detail.crmRetry')}
                  </Button>
                )}
              </>
            ) : (
              <p className="muted">{lead.crmLink.connected ? t('leads.detail.crmOnHandOff') : t('leads.detail.crmNone')}</p>
            )}
          </Card>
          {lead.history.length > 0 && (
            <Card title={t('leads.detail.scoreHistory')}>
              <ul className="leads-score-history">
                {lead.history.map((item, index) => (
                  <li key={index}>
                    <span className="num">
                      {item.before} → {item.after}
                    </span>{' '}
                    <span className="muted">{formatDateTime(t, item.at, props.timeZone)}</span>
                    {item.becameMql && <StatusChip tone="info">{t('leads.column.mql')}</StatusChip>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
      <Modal
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={asking ? t(`leads.action.${keyPart(asking)}` as MessageKey) : ''}
        footer={
          <>
            <Button onClick={() => setAsking(null)}>{t('leads.cancel')}</Button>
            <Button variant="primary" loading={busy === asking} disabled={!reason.trim()} onClick={() => asking && void move(asking, reason.trim())}>
              {asking ? t(`leads.action.${keyPart(asking)}` as MessageKey) : ''}
            </Button>
          </>
        }
      >
        <TextField label={t('leads.reasonLabel')} required value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
      </Modal>
      <Modal
        open={contactOpen}
        onClose={() => setContactOpen(false)}
        title={t('leads.detail.logContact')}
        footer={
          <>
            <Button onClick={() => setContactOpen(false)}>{t('leads.cancel')}</Button>
            <Button
              variant="primary"
              loading={busy === 'contact'}
              onClick={() =>
                void call('contact', `/v1/leads/${lead.id}/contacted`, { kind, ...(note.trim() ? { note: note.trim() } : {}) }, t('leads.detail.contactLogged')).then((ok) => {
                  if (ok) {
                    setContactOpen(false);
                    setNote('');
                  }
                })
              }
            >
              {t('leads.save')}
            </Button>
          </>
        }
      >
        <div className="leads-stack">
          <SelectField label={t('leads.detail.how')} value={kind} options={CONTACT_KINDS.map((item) => ({ value: item, label: t(`leads.contactKind.${keyPart(item)}` as MessageKey) }))} onChange={(event) => setKind(event.target.value)} />
          <TextAreaField label={t('leads.detail.note')} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
        </div>
      </Modal>
      <Modal
        open={wonOpen !== null}
        onClose={() => setWonOpen(null)}
        title={wonOpen === 'edit' ? t('leads.won.title') : t('leads.action.won')}
        footer={
          <>
            <Button onClick={() => setWonOpen(null)}>{t('leads.cancel')}</Button>
            <Button variant="primary" loading={busy === 'won' || busy === 'won-amount'} disabled={wonOpen === 'edit' && !wonDraft.amount.trim()} onClick={() => void saveWon()}>
              {wonOpen === 'edit' ? t('leads.save') : t('leads.action.won')}
            </Button>
          </>
        }
      >
        <div className="leads-stack">
          <p className="muted">{t('leads.won.help')}</p>
          <TextField label={t('leads.won.amount')} inputMode="decimal" dir="ltr" value={wonDraft.amount} onChange={(event) => setWonDraft({ ...wonDraft, amount: event.target.value })} />
          <TextField label={t('leads.won.currency')} dir="ltr" maxLength={3} value={wonDraft.currency} onChange={(event) => setWonDraft({ ...wonDraft, currency: event.target.value.toUpperCase() })} />
        </div>
      </Modal>
    </div>
  );
}
