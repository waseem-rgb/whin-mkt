// M10-04: a contact's touchpoints, read from where the other modules already record what happened
// (no copy is kept, so a report is always current; WD-116 lists the indexes that keep it fast):
//  - leads (every lead record: forms, landing pages, Meta / Google / LinkedIn ad leads,
//    click-to-WhatsApp, lead sites, missed calls…), with their campaign and UTM tags;
//  - form answers that did not make a lead of their own (a known person filling a form again);
//  - page views on the contact's timeline (type "page_view", with UTM / campaign in the summary);
//  - email link clicks, WhatsApp and SMS link clicks (broadcasts);
//  - entering a journey;
//  - sends (emails sent, WhatsApp / SMS campaign messages) only when the company counts sends.
import type pg from 'pg';

export const CHANNELS = ['web', 'email', 'whatsapp', 'sms', 'paid_social', 'paid_search', 'social', 'directory', 'phone', 'journey', 'other'] as const;
export type Channel = (typeof CHANNELS)[number];

export type TouchKind = 'lead' | 'form' | 'page_view' | 'email_click' | 'whatsapp_click' | 'sms_click' | 'journey' | 'email_send' | 'whatsapp_send' | 'sms_send';

export type Touch = {
  id: string;
  at: number;
  contactId: string | null;
  /** Null: a page view that names no brand (it counts for the contact's leads of every brand). */
  brandId: string | null;
  kind: TouchKind;
  channel: Channel;
  campaignId: string | null;
};

type Raw = {
  id: string;
  at: Date;
  contact_id: string | null;
  brand_id: string | null;
  kind: string;
  source: string | null;
  lead_channel: string | null;
  campaign_id: string | null;
  utm_campaign: string | null;
  utm_medium: string | null;
  utm_source: string | null;
};

const SOCIAL_SOURCES = ['facebook', 'fb', 'instagram', 'ig', 'meta', 'linkedin', 'twitter', 'x', 'tiktok', 'snapchat', 'youtube'];

/** The channel a UTM medium names, when it names one. */
export function channelOfUtm(medium: string | null | undefined, source: string | null | undefined): Channel | null {
  const m = (medium ?? '').trim().toLowerCase();
  const s = (source ?? '').trim().toLowerCase();
  if (!m) return null;
  if (m === 'email' || m === 'newsletter') return 'email';
  if (m === 'whatsapp') return 'whatsapp';
  if (m === 'sms') return 'sms';
  if (m === 'paid_social' || m === 'paidsocial' || m === 'paid-social') return 'paid_social';
  if (['cpc', 'ppc', 'paid', 'paid_search', 'paidsearch', 'display', 'ads'].includes(m)) return SOCIAL_SOURCES.includes(s) ? 'paid_social' : 'paid_search';
  if (m === 'social' || m === 'organic_social') return 'social';
  if (m === 'directory') return 'directory';
  return null;
}

/** The channel of a lead from its source (and UTM when the source is a web form). */
export function channelOfLead(source: string, leadChannel: string | null, utmMedium?: string | null, utmSource?: string | null): Channel {
  if (source === 'ad_meta' || source === 'ad_linkedin') return 'paid_social';
  if (source === 'ad_google') return 'paid_search';
  if (source === 'click_to_whatsapp' || source === 'whatsapp') return 'whatsapp';
  if (source === 'conversation') return leadChannel === 'email' || leadChannel === 'sms' ? leadChannel : 'whatsapp';
  if (source === 'missed_call') return 'phone';
  if (source === 'directory' || source.startsWith('site_')) return 'directory';
  if (source === 'form' || source === 'landing_page' || source === 'website_chat') return channelOfUtm(utmMedium, utmSource) ?? 'web';
  return channelOfUtm(utmMedium, utmSource) ?? 'other';
}

function channelOf(raw: Raw): Channel {
  switch (raw.kind) {
    case 'lead':
      return channelOfLead(raw.source ?? 'manual', raw.lead_channel, raw.utm_medium, raw.utm_source);
    case 'form':
    case 'page_view':
      return channelOfUtm(raw.utm_medium, raw.utm_source) ?? 'web';
    case 'email_click':
    case 'email_send':
      return 'email';
    case 'whatsapp_click':
    case 'whatsapp_send':
      return 'whatsapp';
    case 'sms_click':
    case 'sms_send':
      return 'sms';
    case 'journey':
      return 'journey';
    default:
      return 'other';
  }
}

const UUID = `'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`;

/**
 * Every touchpoint of these contacts on these brands between two instants. A UTM campaign with no
 * WHIN campaign id is matched to the campaign whose activity carries it (as lead intake does).
 */
export async function loadTouches(client: pg.PoolClient, input: { contactIds: string[]; brandIds: string[]; from: Date; to: Date; includeSends: boolean }): Promise<Touch[]> {
  if (!input.contactIds.length || !input.brandIds.length) return [];
  const { rows } = await client.query<Raw>(
    `SELECT 'lead:' || r.id AS id, r.created_at AS at, r.contact_id, r.brand_id, 'lead' AS kind, r.source, r.channel AS lead_channel, r.campaign_id,
            r.utm->>'utm_campaign' AS utm_campaign, r.utm->>'utm_medium' AS utm_medium, r.utm->>'utm_source' AS utm_source
       FROM pipeline.records r
      WHERE r.kind = 'lead' AND r.contact_id = ANY($1::uuid[]) AND r.brand_id = ANY($2::uuid[]) AND r.created_at BETWEEN $3 AND $4
     UNION ALL
     SELECT 'form:' || s.id, s.received_at, s.contact_id, s.brand_id, 'form', 'form', NULL, s.campaign_id, s.utm->>'utm_campaign', s.utm->>'utm_medium', s.utm->>'utm_source'
       FROM forms.submissions s
      WHERE s.status = 'received' AND s.lead_id IS NULL AND s.contact_id = ANY($1::uuid[]) AND s.brand_id = ANY($2::uuid[]) AND s.received_at BETWEEN $3 AND $4
     UNION ALL
     SELECT 'page:' || e.id, e.occurred_at, e.contact_id, CASE WHEN e.summary->>'brandId' ~ ${UUID} THEN (e.summary->>'brandId')::uuid END, 'page_view', NULL, NULL,
            CASE WHEN e.summary->>'campaignId' ~ ${UUID} THEN (e.summary->>'campaignId')::uuid END, e.summary->'utm'->>'utm_campaign', e.summary->'utm'->>'utm_medium', e.summary->'utm'->>'utm_source'
       FROM contacts.events e
      WHERE e.type = 'page_view' AND e.contact_id = ANY($1::uuid[]) AND e.occurred_at BETWEEN $3 AND $4
     UNION ALL
     SELECT 'email_click:' || c.id, c.clicked_at, m.contact_id, s.brand_id, 'email_click', NULL, NULL, s.campaign_id, NULL, NULL, NULL
       FROM email.send_messages m JOIN email.link_clicks c ON c.message_id = m.id JOIN email.sends s ON s.id = m.send_id
      WHERE m.contact_id = ANY($1::uuid[]) AND m.brand_id = ANY($2::uuid[]) AND c.clicked_at BETWEEN $3 AND $4
     UNION ALL
     SELECT b.channel || '_click:' || c.id, c.clicked_at, r.contact_id, b.brand_id, b.channel || '_click', NULL, NULL, b.campaign_id, NULL, NULL, NULL
       FROM messaging.broadcast_recipients r JOIN messaging.broadcast_clicks c ON c.recipient_id = r.id JOIN messaging.broadcasts b ON b.id = c.broadcast_id
      WHERE r.contact_id = ANY($1::uuid[]) AND b.brand_id = ANY($2::uuid[]) AND c.clicked_at BETWEEN $3 AND $4
     UNION ALL
     SELECT 'journey:' || n.id, n.entered_at, n.contact_id, j.brand_id, 'journey', NULL, NULL, j.campaign_id, NULL, NULL, NULL
       FROM journeys.enrolments n JOIN journeys.journeys j ON j.id = n.journey_id
      WHERE n.contact_id = ANY($1::uuid[]) AND j.brand_id = ANY($2::uuid[]) AND n.entered_at BETWEEN $3 AND $4
     UNION ALL
     SELECT 'email_send:' || m.id, m.sent_at, m.contact_id, m.brand_id, 'email_send', NULL, NULL, s.campaign_id, NULL, NULL, NULL
       FROM email.send_messages m JOIN email.sends s ON s.id = m.send_id
      WHERE $5::boolean AND m.status = 'sent' AND m.contact_id = ANY($1::uuid[]) AND m.brand_id = ANY($2::uuid[]) AND m.sent_at BETWEEN $3 AND $4
     UNION ALL
     SELECT m.channel || '_send:' || m.id, m.created_at, m.contact_id, m.brand_id, m.channel || '_send', NULL, NULL, m.campaign_id, NULL, NULL, NULL
       FROM messaging.messages m
      WHERE $5::boolean AND m.kind = 'campaign' AND m.status IN ('sent', 'delivered', 'read') AND m.contact_id = ANY($1::uuid[]) AND m.brand_id = ANY($2::uuid[]) AND m.created_at BETWEEN $3 AND $4`,
    [input.contactIds, input.brandIds, input.from, input.to, input.includeSends],
  );
  const campaignOf = await utmCampaigns(client, rows);
  return rows.map((raw) => ({
    id: raw.id,
    at: raw.at.getTime(),
    contactId: raw.contact_id,
    brandId: raw.brand_id,
    kind: raw.kind as TouchKind,
    channel: channelOf(raw),
    campaignId: raw.campaign_id ?? campaignOf(raw.utm_campaign, raw.brand_id),
  }));
}

/** UTM campaign → WHIN campaign (same brand first, then a campaign for every brand; newest activity). */
async function utmCampaigns(client: pg.PoolClient, rows: Raw[]): Promise<(utm: string | null, brandId: string | null) => string | null> {
  const wanted = [...new Set(rows.filter((row) => !row.campaign_id && row.utm_campaign).map((row) => row.utm_campaign!.trim().toLowerCase()))];
  if (!wanted.length) return () => null;
  const { rows: found } = await client.query<{ utm: string; id: string; brand_id: string | null }>(
    `SELECT a.utm_campaign AS utm, c.id, c.brand_id FROM campaigns.activities a JOIN campaigns.campaigns c ON c.id = a.campaign_id
      WHERE a.removed_at IS NULL AND a.utm_campaign = ANY($1::text[]) ORDER BY c.brand_id NULLS LAST, a.created_at DESC`,
    [wanted],
  );
  return (utm, brandId) => {
    if (!utm) return null;
    const key = utm.trim().toLowerCase();
    return found.find((row) => row.utm === key && brandId !== null && row.brand_id === brandId)?.id ?? found.find((row) => row.utm === key && row.brand_id === null)?.id ?? (brandId === null ? (found.find((row) => row.utm === key)?.id ?? null) : null);
  };
}
