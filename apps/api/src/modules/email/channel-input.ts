// M06-06: checks the body of PUT /v1/email/channels/:brandId (one problem list, every field at once).
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { normaliseDomain } from './dns.js';
import { adapterFor } from './providers/registry.js';
import { isProvider, MODES, type ProviderKind, type ProviderMode, type ProviderSecrets, type ProviderSettings } from './providers/types.js';

/** QA-08: the ports a custom SMTP server may use (SMTP, SMTPS, submission, the common alternative). */
export const SMTP_PORTS: readonly number[] = [25, 465, 587, 2525];

export type ChannelInput = {
  provider: ProviderKind;
  mode: ProviderMode;
  settings: ProviderSettings;
  /** undefined: keep the saved secrets; an object: replace them. */
  secrets: ProviderSecrets | undefined;
  perSecond: number;
  perDay: number;
  ipMode: 'shared' | 'dedicated';
  sandbox: boolean;
};

const SECRET_KEYS: (keyof ProviderSecrets)[] = ['apiKey', 'accessKeyId', 'secretAccessKey', 'username', 'password', 'webhookSigningKey'];
const HOST = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

function int(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

export function parseChannelInput(body: unknown): ChannelInput {
  const input = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const problems: FieldProblem[] = [];
  const provider = input.provider;
  if (provider === undefined) problems.push({ field: 'provider', code: 'field_required' });
  else if (!isProvider(provider)) problems.push({ field: 'provider', code: 'invalid_choice' });
  const mode = input.mode ?? 'mock';
  if (!(MODES as readonly unknown[]).includes(mode)) problems.push({ field: 'mode', code: 'invalid_choice' });
  else if (provider === 'mock' && mode !== 'mock') problems.push({ field: 'mode', code: 'invalid_choice' });

  const raw = (input.settings && typeof input.settings === 'object' && !Array.isArray(input.settings) ? input.settings : {}) as Record<string, unknown>;
  const settings: ProviderSettings = {};
  const text = (key: keyof ProviderSettings, pattern: RegExp, max = 200) => {
    const value = raw[key];
    if (value === undefined || value === null || value === '') return;
    if (typeof value !== 'string' || value.trim().length > max || !pattern.test(value.trim())) problems.push({ field: `settings.${key}`, code: 'field_invalid' });
    else (settings as Record<string, unknown>)[key] = value.trim();
  };
  text('region', /^[a-z]{2}(-[a-z]+)+-\d$/);
  text('configurationSet', /^[A-Za-z0-9_-]{1,64}$/);
  text('snsTopicArn', /^arn:aws(-cn)?:sns:[a-z0-9-]+:\d{12}:[A-Za-z0-9_-]{1,256}$/, 300);
  text('webhookPublicKey', /^[A-Za-z0-9+/=\s-]{40,600}$|^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----$/, 800);
  text('host', HOST);
  text('dkimSelector', /^[a-z0-9-]{1,63}$/i);
  if (raw.apiRegion !== undefined && raw.apiRegion !== null && raw.apiRegion !== '') {
    if (raw.apiRegion !== 'us' && raw.apiRegion !== 'eu') problems.push({ field: 'settings.apiRegion', code: 'invalid_choice' });
    else settings.apiRegion = raw.apiRegion;
  }
  for (const key of ['mailgunDomain', 'spfInclude'] as const) {
    if (raw[key] === undefined || raw[key] === null || raw[key] === '') continue;
    const domain = normaliseDomain(raw[key]);
    if (!domain) problems.push({ field: `settings.${key}`, code: 'field_invalid' });
    else settings[key] = domain;
  }
  if (raw.port !== undefined && raw.port !== null && raw.port !== '') {
    const port = int(raw.port, 1, 65535);
    // QA-08: only the mail submission ports (no aiming the SMTP client at other services).
    if (port === null || !SMTP_PORTS.includes(port)) problems.push({ field: 'settings.port', code: 'field_invalid' });
    else settings.port = port;
  }
  if (raw.secure !== undefined) {
    if (typeof raw.secure !== 'boolean') problems.push({ field: 'settings.secure', code: 'field_invalid' });
    else settings.secure = raw.secure;
  }

  let secrets: ProviderSecrets | undefined;
  if (input.secrets !== undefined && input.secrets !== null) {
    if (typeof input.secrets !== 'object' || Array.isArray(input.secrets)) problems.push({ field: 'secrets', code: 'field_invalid' });
    else {
      secrets = {};
      for (const [key, value] of Object.entries(input.secrets as Record<string, unknown>)) {
        if (!(SECRET_KEYS as string[]).includes(key)) problems.push({ field: `secrets.${key}`, code: 'invalid_choice' });
        else if (value === '' || value === null) continue;
        else if (typeof value !== 'string' || value.length > 500 || /\s/.test(value.trim()) || value.trim().length < 4) problems.push({ field: `secrets.${key}`, code: 'field_invalid' });
        else secrets[key as keyof ProviderSecrets] = value.trim();
      }
    }
  }

  const perSecond = int(input.perSecond, 1, 1000);
  if (input.perSecond === undefined) problems.push({ field: 'perSecond', code: 'field_required' });
  else if (perSecond === null) problems.push({ field: 'perSecond', code: 'field_invalid' });
  const perDay = int(input.perDay, 1, 10_000_000);
  if (input.perDay === undefined) problems.push({ field: 'perDay', code: 'field_required' });
  else if (perDay === null) problems.push({ field: 'perDay', code: 'field_invalid' });
  const ipMode = input.ipMode ?? 'shared';
  if (ipMode !== 'shared' && ipMode !== 'dedicated') problems.push({ field: 'ipMode', code: 'invalid_choice' });
  const sandbox = input.sandbox ?? true;
  if (typeof sandbox !== 'boolean') problems.push({ field: 'sandbox', code: 'field_invalid' });

  if (problems.length) throw ApiError.invalidFields(problems);
  const kind = provider as ProviderKind;
  // A live set-up needs every setting its provider needs.
  if (mode === 'live') {
    const missing = adapterFor(kind).requiredSettings.filter((key) => settings[key] === undefined);
    if (kind === 'ses' && !settings.snsTopicArn) missing.push('snsTopicArn');
    if (kind === 'sendgrid' && !settings.webhookPublicKey) missing.push('webhookPublicKey');
    if (kind === 'mailgun' && !settings.mailgunDomain) missing.push('mailgunDomain');
    if (missing.length) throw ApiError.invalidFields(missing.map((key) => ({ field: `settings.${key}`, code: 'field_required' as const })));
  }
  if (ipMode === 'dedicated' && !adapterFor(kind).supportsDedicatedIp) throw new ApiError(422, 'email_dedicated_ip_unsupported', [{ field: 'ipMode', code: 'email_dedicated_ip_unsupported' }]);
  return { provider: kind, mode: mode as ProviderMode, settings, secrets, perSecond: perSecond!, perDay: perDay!, ipMode: ipMode as 'shared' | 'dedicated', sandbox: sandbox as boolean };
}
