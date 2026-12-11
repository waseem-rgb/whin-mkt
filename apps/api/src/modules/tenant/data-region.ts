// M19-07: each company's data region and where each provider processes its data (WD-237).
import type pg from 'pg';

/** Where a company's data is kept. India first; the others are listed as coming. */
export const DATA_REGIONS = ['india', 'uae', 'eu', 'us'] as const;
export type DataRegion = (typeof DATA_REGIONS)[number];
export const AVAILABLE_REGIONS: readonly DataRegion[] = ['india'];

/** Where a provider processes the data it is sent. `this_server`: nothing leaves our servers (mock). */
export type ProcessingLocation = DataRegion | 'this_server' | 'unknown';

export type RegionSettings = { dataRegion: DataRegion; outsideRegionAllowed: boolean };

export function isDataRegion(value: unknown): value is DataRegion {
  return typeof value === 'string' && (DATA_REGIONS as readonly string[]).includes(value);
}

/** A provider's region code (AI providers: local, in, ae, eu, us, none) as a location. */
export function locationOfCode(code: string): ProcessingLocation {
  switch (code.toLowerCase()) {
    case 'local':
    case 'none':
      return 'this_server';
    case 'in':
    case 'india':
      return 'india';
    case 'ae':
    case 'uae':
      return 'uae';
    case 'eu':
      return 'eu';
    case 'us':
      return 'us';
    default:
      return 'unknown';
  }
}

/** An AWS region name (ap-south-1, me-central-1, eu-west-1, us-east-1) as a location. */
function awsLocation(region: string): ProcessingLocation {
  if (/^ap-south-/.test(region)) return 'india';
  if (/^me-central-/.test(region)) return 'uae';
  if (/^eu-/.test(region)) return 'eu';
  if (/^us-/.test(region)) return 'us';
  return 'unknown';
}

/**
 * Where an email provider processes mail (WD-237). Mock: our own test mailbox. SES: the AWS region
 * chosen. Mailgun: EU or US by its API region. SendGrid: US. Brevo: EU. SMTP: whatever server the
 * company named, so unknown (treated as outside the region).
 */
export function emailProviderLocation(provider: string, mode: string, settings: Record<string, unknown> = {}): ProcessingLocation {
  if (mode === 'mock' || provider === 'mock') return 'this_server';
  switch (provider) {
    case 'ses':
      return awsLocation(typeof settings.region === 'string' && settings.region ? settings.region : 'us-east-1');
    case 'mailgun':
      return settings.apiRegion === 'eu' ? 'eu' : 'us';
    case 'sendgrid':
      return 'us';
    case 'brevo':
      return 'eu';
    // M20-01: Resend sends from the AWS region chosen for the domain (us-east-1 unless set).
    case 'resend':
      return awsLocation(typeof settings.region === 'string' && settings.region ? settings.region : 'us-east-1');
    default:
      return 'unknown';
  }
}

/**
 * Where a WhatsApp / SMS provider processes messages (WD-237). Mock: this server. Meta's Cloud API
 * and Twilio promise no Indian or UAE processing: US.
 */
export function messagingProviderLocation(provider: string, mode: string): ProcessingLocation {
  if (mode === 'mock' || provider === 'mock') return 'this_server';
  if (provider === 'meta_cloud' || provider === 'twilio') return 'us';
  // M20-02 / M20-03: Gupshup and MSG91 are Indian services (WD-304).
  if (provider === 'gupshup' || provider === 'msg91') return 'india';
  return 'unknown';
}

/**
 * Where an ad platform receives the hashed customer lists of an audience (WD-237, fix round 1).
 * The mock: this server. Google Ads, Meta and LinkedIn promise no Indian or UAE processing: US.
 */
export function adsPlatformLocation(platform: string, mode: 'mock' | 'live'): ProcessingLocation {
  if (mode === 'mock') return 'this_server';
  if (platform === 'google' || platform === 'meta' || platform === 'linkedin') return 'us';
  return 'unknown';
}

/**
 * Where a push message is handled (WD-237, fix round 1). Mock: this server. Web push goes through the
 * browser maker's push service (Google, Mozilla, Apple, Microsoft), wherever the browser points:
 * unknown. Firebase (Android) and Apple's APNs: US.
 */
export function pushProviderLocation(platform: string, mode: string): ProcessingLocation {
  if (mode !== 'live') return 'this_server';
  if (platform === 'android' || platform === 'ios') return 'us';
  return 'unknown';
}

/** The one rule for AI, email, messaging, ads and push providers: in the region, on our server, or allowed. */
export function processingAllowed(location: ProcessingLocation, settings: RegionSettings): boolean {
  if (location === 'this_server' || location === settings.dataRegion) return true;
  return settings.outsideRegionAllowed;
}

/** The open company's region settings (inside its tenant transaction). */
export async function regionSettings(client: pg.PoolClient, tenantId: string): Promise<RegionSettings> {
  const { rows } = await client.query<{ data_region: DataRegion; providers_outside_region: boolean }>(
    'SELECT data_region, providers_outside_region FROM tenant.companies WHERE id = $1',
    [tenantId],
  );
  return { dataRegion: rows[0]?.data_region ?? 'india', outsideRegionAllowed: rows[0]?.providers_outside_region ?? true };
}

/** The failure recorded on a message refused for its provider's location. */
export const REGION_REFUSED = 'region_not_allowed' as const;
