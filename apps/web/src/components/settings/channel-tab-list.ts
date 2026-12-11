// Settings › Channels tabs (M07-09; Push: M07-07). A plain module so the server page and the client tabs share it.
// M20-05: RCS (voice and direct mail follow).
export const CHANNEL_TABS = ['email', 'whatsapp', 'sms', 'push', 'rcs', /* M20-09 */ 'voice', /* M20-10 */ 'mail'] as const;
export type ChannelTab = (typeof CHANNEL_TABS)[number];
