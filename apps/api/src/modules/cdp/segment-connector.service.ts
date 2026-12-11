// M22-06: Segment as a source. Segment's Webhooks destination sends each event (or a batch) signed
// with the connection's shared secret (x-signature, HMAC-SHA1); the hub checks it, then the events
// go through the CDP's own rules (M21-01: checks, the country pack's consent rule, once per
// messageId, identity) under the connector's server source. Nothing else is trusted from Segment.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { type Counts, HubRecordsService } from '../integrations/hub/hub-records.service.js';
import { HubSyncService } from '../integrations/hub/hub-sync.service.js';
import { CdpIngestService } from './ingest.service.js';

/** At most this many events in one call (Segment batches up to 100 when batching is on). */
const MAX_EVENTS = 100;

@Injectable()
export class SegmentConnectorService implements OnModuleInit {
  constructor(
    @Inject(HubSyncService) private readonly sync: HubSyncService,
    @Inject(HubRecordsService) private readonly records: HubRecordsService,
    @Inject(CdpIngestService) private readonly ingest: CdpIngestService,
  ) {}

  onModuleInit(): void {
    this.sync.registerWebhook('segment', async ({ client, row, provider, body, now }): Promise<Counts> => {
      const events = body && typeof body === 'object' && Array.isArray((body as { batch?: unknown }).batch) ? ((body as { batch: unknown[] }).batch) : [body];
      if (!events.length || events.length > MAX_EVENTS) return { received: events.length, refused: events.length };
      const sourceId = await this.records.ensureCdpSource(client, row.id, provider);
      const result = await this.ingest.ingestFromConnector(client, sourceId, events.map(withConsent), now);
      return { received: result.received, kept: result.kept, counted: result.counted, duplicates: result.duplicates, refused: result.refused.length };
    });
  }
}

/**
 * Segment's consent ("context.consent.categoryPreferences": Analytics, Advertising / Marketing) read
 * as the CDP's flags when the event does not carry them already. No preference: no flag (the
 * country pack's rule decides).
 */
export function withConsent(event: unknown): unknown {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return event;
  const raw = event as Record<string, unknown>;
  const context = raw.context && typeof raw.context === 'object' && !Array.isArray(raw.context) ? (raw.context as Record<string, unknown>) : {};
  const consent = context.consent && typeof context.consent === 'object' && !Array.isArray(context.consent) ? (context.consent as Record<string, unknown>) : {};
  const preferences = consent.categoryPreferences && typeof consent.categoryPreferences === 'object' ? (consent.categoryPreferences as Record<string, unknown>) : {};
  const pick = (...names: string[]) => names.map((name) => preferences[name]).find((value) => typeof value === 'boolean') as boolean | undefined;
  const analytics = typeof consent.analytics === 'boolean' ? consent.analytics : pick('Analytics', 'analytics');
  const marketing = typeof consent.marketing === 'boolean' ? consent.marketing : pick('Advertising', 'Marketing', 'advertising', 'marketing');
  const flags: Record<string, boolean> = {};
  if (analytics !== undefined) flags.analytics = analytics;
  if (marketing !== undefined) flags.marketing = marketing;
  return { ...raw, context: { ...context, consent: flags } };
}
