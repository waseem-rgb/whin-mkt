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
