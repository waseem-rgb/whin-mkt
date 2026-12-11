// M20-05: the providers of the channels kept in channels.providers (RCS now; voice and direct mail
// add theirs here). Each lists the settings it needs (not secret), whether it has a key (sealed,
// last 4 shown) and what kind of key, and whether it is the practice provider (answers on this
// computer). Live providers are used only in mode "live", with the company's Live sending switch
// on and CHANNELS_PROVIDER_LIVE=on on the server (never under tests).
export const OTHER_CHANNELS = ['rcs', 'voice', 'mail'] as const;
export type OtherChannel = (typeof OTHER_CHANNELS)[number];

export type SettingSpec = { name: string; required: boolean; pattern: RegExp; max: number };
export type KeySpec = { kind: 'service_account' | 'token' | 'pair'; check: (value: string) => boolean };
export type ProviderSpec = { id: string; channel: OtherChannel; practice: boolean; settings: SettingSpec[]; key: KeySpec | null };

const isServiceAccount = (value: string) => {
  try {
    const json = JSON.parse(value) as Record<string, unknown>;
    return json.type === 'service_account' && typeof json.client_email === 'string' && typeof json.private_key === 'string';
  } catch {
    return false;
  }
};

const MAIL_SETTINGS: SettingSpec[] = [
  { name: 'fromName', required: true, pattern: /^[^\n<>]{2,40}$/, max: 40 },
  { name: 'fromLine1', required: true, pattern: /^[^\n<>]{2,200}$/, max: 200 },
  { name: 'fromCity', required: true, pattern: /^[^\n<>]{2,100}$/, max: 100 },
  { name: 'fromRegion', required: false, pattern: /^[^\n<>]{1,100}$/, max: 100 },
  { name: 'fromPostalCode', required: false, pattern: /^[A-Za-z0-9 -]{2,12}$/, max: 12 },
  { name: 'fromCountry', required: true, pattern: /^[A-Z]{2}$/, max: 2 },
  { name: 'pricePerPiece', required: false, pattern: /^\d{1,4}(\.\d{1,2})?$/, max: 7 },
  { name: 'currency', required: false, pattern: /^[A-Z]{3}$/, max: 3 },
];

export const PROVIDER_SPECS: ProviderSpec[] = [
  { id: 'practice', channel: 'rcs', practice: true, settings: [{ name: 'agentName', required: false, pattern: /^[^\n<>]{2,60}$/, max: 60 }], key: null },
  {
    id: 'google_rbm',
    channel: 'rcs',
    practice: false,
    settings: [
      { name: 'agentId', required: true, pattern: /^[A-Za-z0-9_.@-]{3,120}$/, max: 120 },
      { name: 'agentName', required: false, pattern: /^[^\n<>]{2,60}$/, max: 60 },
    ],
    key: { kind: 'service_account', check: isServiceAccount },
  },
  // M20-09: voice calls with an IVR menu. The caller ID is the number people see (Twilio: a
  // number bought in the account; Exotel: an ExoPhone, with the account's own call flow).
  { id: 'practice', channel: 'voice', practice: true, settings: [{ name: 'callerId', required: false, pattern: /^\+[1-9]\d{6,14}$/, max: 16 }], key: null },
  {
    id: 'twilio',
    channel: 'voice',
    practice: false,
    settings: [
      { name: 'accountSid', required: true, pattern: /^AC[0-9a-f]{32}$/, max: 34 },
      { name: 'callerId', required: true, pattern: /^\+[1-9]\d{6,14}$/, max: 16 },
    ],
    key: { kind: 'token', check: (value) => /^[0-9a-f]{32}$/.test(value) },
  },
  {
    id: 'exotel',
    channel: 'voice',
    practice: false,
    settings: [
      { name: 'accountSid', required: true, pattern: /^[a-z0-9-]{3,60}$/, max: 60 },
      { name: 'subdomain', required: true, pattern: /^api(\.in)?\.exotel\.com$/, max: 30 },
      { name: 'callerId', required: true, pattern: /^\+?[0-9]{8,15}$/, max: 16 },
      { name: 'flowUrl', required: true, pattern: /^https:\/\/my\.exotel\.com\/[A-Za-z0-9/_.-]{3,200}$/, max: 220 },
    ],
    key: { kind: 'pair', check: (value) => /^[A-Za-z0-9]{8,100}:[A-Za-z0-9]{8,100}$/.test(value) },
  },
  // M20-10: direct mail. The return address and the price per piece are the set-up's settings.
  ...(['practice', 'lob', 'postgrid'] as const).map((id) => ({
    id,
    channel: 'mail' as const,
    practice: id === 'practice',
    settings: MAIL_SETTINGS,
    key: id === 'practice' ? null : ({ kind: 'token', check: (value: string) => /^[A-Za-z0-9_-]{16,120}$/.test(value) } as KeySpec),
  })),
];

export function specOf(channel: OtherChannel, provider: string): ProviderSpec | null {
  return PROVIDER_SPECS.find((spec) => spec.channel === channel && spec.id === provider) ?? null;
}

/** What the screen needs to draw the set-up form (no patterns, no secrets). */
export function specsView(channel: OtherChannel) {
  return PROVIDER_SPECS.filter((spec) => spec.channel === channel).map((spec) => ({ id: spec.id, practice: spec.practice, settings: spec.settings.map((item) => ({ name: item.name, required: item.required })), key: spec.key ? spec.key.kind : null }));
}

/** The server switch for live calls of these channels (never under tests). */
export function liveCallsAllowed(): boolean {
  return process.env.CHANNELS_PROVIDER_LIVE === 'on' && process.env.NODE_ENV !== 'test' && !process.env.VITEST;
}
