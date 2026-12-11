// M20 fix round 1 (review issue 2): the category a fallback message goes as on its new channel.
// WhatsApp uses Meta's categories (marketing, utility, authentication); SMS and the others use the
// pack's own (India's SMS: the TRAI DLT ones). A WhatsApp marketing message falls back as a
// promotional SMS, so the DND / NCPR scrub, the promotional window and the promotional sender rules
// apply; utility goes as the pack's service category and authentication as transactional. A
// marketing-class message never maps to a non-marketing category. Pure: no database.
import { CATEGORIES_BY_CHANNEL, type Category, type Channel, type LoadedPack } from '../country-packs/pack-types.js';

/** Per source category, the target categories to try in order (the first the channel lists wins). */
const PREFERENCE: Record<Category, readonly Category[]> = {
  marketing: ['promotional', 'marketing'],
  promotional: ['promotional', 'marketing'],
  'service-explicit': ['service-explicit', 'promotional', 'marketing'],
  utility: ['service-implicit', 'service', 'transactional', 'utility'],
  service: ['service', 'service-implicit', 'utility'],
  'service-implicit': ['service-implicit', 'service', 'utility'],
  authentication: ['transactional', 'authentication'],
  transactional: ['transactional', 'utility'],
};

/** The categories a channel's messages may have under this pack. */
export function channelCategories(channel: Channel, pack: Pick<LoadedPack, 'channels'> | null): readonly Category[] {
  if (channel === 'whatsapp') return CATEGORIES_BY_CHANNEL.whatsapp;
  const own = (pack?.channels[channel] as { categories?: Category[] } | undefined)?.categories;
  return own?.length ? own : CATEGORIES_BY_CHANNEL[channel];
}

/** The fallback's category on `toChannel`; null when the pack cannot classify it (no fallback then). */
export function fallbackCategory(category: Category, toChannel: Channel, pack: Pick<LoadedPack, 'channels'> | null): Category | null {
  const allowed = channelCategories(toChannel, pack);
  return (PREFERENCE[category] ?? []).find((candidate) => allowed.includes(candidate)) ?? null;
}
