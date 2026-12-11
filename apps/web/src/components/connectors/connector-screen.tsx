'use client';

import { Card } from '@whinora/whin-ui';
import { useI18n } from '@/i18n/i18n-provider';
import type { ConnectorDetail } from '@/lib/connectors';
import { Ga4DailyPanel, SegmentGuide } from './analytics-panels';
import { ChatPanel } from './chat-panel';
import { ConnectorDetailView } from './connector-detail';
import { WarehousePanel } from './warehouse-panel';

/**
 * M22: a connector's page. Later stories add their connector's own panel (open tickets, GA4 numbers,
 * warehouse models, chat links) through `extra`.
 */
export function ConnectorScreen(props: { initial: ConnectorDetail; timeZone: string; manage: boolean; lists: boolean }) {
  return (
    <ConnectorDetailView
      initial={props.initial}
      timeZone={props.timeZone}
      extra={(detail) => (detail.category === 'crm' ? <CrmRules /> : detail.provider === 'ga4' ? <Ga4DailyPanel /> : detail.provider === 'segment' ? <SegmentGuide /> : (detail.provider === 'slack' || detail.provider === 'teams') && detail.status === 'connected' ? <ChatPanel provider={detail.provider} providerName={detail.name} mock={detail.mode === 'mock'} manage={props.manage} timeZone={props.timeZone} /> : detail.category === 'warehouse' && detail.status === 'connected' ? <WarehousePanel provider={detail.provider} manage={props.manage} lists={props.lists} timeZone={props.timeZone} /> : null)}
    />
  );
}

/** M22-02: what a CRM connector brings in and sends out, in plain words. */
function CrmRules() {
  const { t } = useI18n();
  return (
    <Card title={t('hub.crm.title')} icon="branch">
      <ul className="hub-rules">
        <li>{t('hub.crm.in')}</li>
        <li>{t('hub.crm.out')}</li>
        <li>{t('hub.crm.rules')}</li>
      </ul>
    </Card>
  );
}
