'use client';

import type { ConnectorDetail } from '@/lib/connectors';
import { ConnectorDetailView } from './connector-detail';

/**
 * M22: a connector's page. Later stories add their connector's own panel (open tickets, GA4 numbers,
 * warehouse models, chat links) through `extra`.
 */
export function ConnectorScreen(props: { initial: ConnectorDetail; timeZone: string }) {
  return <ConnectorDetailView initial={props.initial} timeZone={props.timeZone} />;
}
