'use client';

import { Card, FactList, Icon, StatusChip } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { COLUMN_TONE, type Column, durationParts, type LeadItem, SLA_TONE, type SlaState, keyPart } from '@/lib/leads';

/** The lead's place in the pipeline (New, MQL, SQL, Accepted, Won, Lost, Rejected): words and colour. */
export function ColumnChip(props: { column: Column }) {
  const { t } = useI18n();
  return <StatusChip tone={COLUMN_TONE[props.column]}>{t(`leads.column.${keyPart(props.column)}` as MessageKey)}</StatusChip>;
}

export function useSourceLabel() {
  const { t } = useI18n();
  return (source: string) => t(`leads.source.${keyPart(source)}` as MessageKey);
}

/**
 * The SLA timer: time left to first contact (counting down every 30 seconds), "Overdue by …" once
 * it has passed, "Contacted" when met. Words, colour and icon, never colour alone.
 */
export function SlaTimer(props: { sla: LeadItem['sla'] }) {
  const { t } = useI18n();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  let state: SlaState = props.sla.state;
  let minutes = props.sla.minutesLeft;
  if (now !== null && props.sla.dueAt && (state === 'running' || state === 'due_soon' || state === 'breached')) {
    minutes = Math.floor((new Date(props.sla.dueAt).getTime() - now) / 60_000);
    state = minutes < 0 ? 'breached' : minutes <= 60 ? 'due_soon' : 'running';
  }
  if (state === 'none') return <span className="muted">{'—'}</span>;
  if (state === 'met') return <StatusChip tone={SLA_TONE.met}>{t('leads.sla.met')}</StatusChip>;
  const parts = durationParts(minutes ?? 0);
  const text = state === 'breached' ? t('leads.sla.overdue', parts) : t('leads.sla.left', parts);
  return (
    <span className="lead-sla" data-state={state}>
      <StatusChip tone={SLA_TONE[state]}>{text}</StatusChip>
      {props.sla.alerted && (
        <span className="lead-sla-alert" title={t('leads.sla.alerted')}>
          <Icon name="bell" size={14} />
          <span className="sr-only">{t('leads.sla.alerted')}</span>
        </span>
      )}
    </span>
  );
}

/** The Lead agent's one line (need · budget · urgency), with the AI mark. */
export function AiLine(props: { line: LeadItem['line']; loading?: boolean }) {
  const { t } = useI18n();
  if (!props.line) return props.loading ? <span className="muted">{t('leads.line.loading')}</span> : <span className="muted">—</span>;
  return (
    <span className="lead-ai-line" title={t('leads.line.title')}>
      <Icon name="ai" size={14} />
      <span>{props.line.text}</span>
    </span>
  );
}

/** M08-06 / M08-08: the ad that brought a lead (ad lead form or click-to-WhatsApp): ids and names only. */
export function AdCard(props: { ad: Record<string, string> }) {
  const { t } = useI18n();
  const ad = props.ad;
  const both = (name?: string, id?: string) => (name && id ? `${name} (${id})` : (name ?? id));
  return (
    <Card title={t('adleads.lead.title')}>
      <FactList
        facts={[
          { id: 'platform', label: t('adleads.lead.platform'), value: ad.platform ? t(`adleads.platform.${ad.kind === 'click_to_whatsapp' ? 'ctwa' : ad.platform}` as MessageKey) : undefined },
          { id: 'campaign', label: t('adleads.lead.campaign'), value: both(ad.campaignName, ad.campaignId), ltr: true },
          { id: 'adset', label: t('adleads.lead.adset'), value: both(ad.adsetName, ad.adsetId), ltr: true },
          { id: 'ad', label: t('adleads.lead.ad'), value: both(ad.adName, ad.adId), ltr: true },
          { id: 'form', label: t('adleads.lead.form'), value: both(ad.formName, ad.formId), ltr: true },
          { id: 'headline', label: t('adleads.lead.headline'), value: ad.headline },
          { id: 'url', label: t('adleads.lead.url'), value: ad.sourceUrl, ltr: true },
        ].filter((fact) => fact.value)}
      />
    </Card>
  );
}

/** M08-07: the directory or property site enquiry that brought the lead (site, enquiry number, listing). */
export function SiteCard(props: { ad: Record<string, string> }) {
  const { t } = useI18n();
  const ad = props.ad;
  return (
    <Card title={t('sites.lead.title')}>
      <FactList
        facts={[
          { id: 'site', label: t('sites.site'), value: ad.siteName },
          { id: 'enquiry', label: t('sites.field.enquiryId'), value: ad.enquiryId, ltr: true },
          { id: 'listing', label: t('sites.field.listing'), value: ad.listing },
        ].filter((fact) => fact.value)}
      />
      {ad.connection && <a href={`/settings/lead-sites/${ad.connection}`}>{t('sites.lead.openConnection')}</a>}
    </Card>
  );
}
