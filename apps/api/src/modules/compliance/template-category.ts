// M07 fix round 1 (MF-1, WD-60): the categories a template may be sent as. The category of a
// WhatsApp or SMS message decides consent, the DND / NCPR / DNCR scrub, the promotional window,
// the sender type (India DLT header, UAE AD- sender), the opt-out line and the local-entity rule,
// so it comes from the template, never from the person sending:
// - promotional template → promotional (SMS, email, push) / marketing (WhatsApp);
// - transactional → transactional / utility or authentication (WhatsApp; marketing too when Meta
//   re-filed it: the stricter category);
// - service → service, service-explicit or service-implicit (India's DLT service kinds) / utility
//   (WhatsApp; marketing when Meta re-filed it).
// Pure: no database. Used by the Compliance guard (every send) and the broadcast set-up.
import type { Category, Channel } from '../country-packs/pack-types.js';

export const TEMPLATE_CATEGORY_VALUES = ['promotional', 'transactional', 'service'] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORY_VALUES)[number];

const FITS: Record<'whatsapp' | 'other', Record<TemplateCategory, readonly Category[]>> = {
  whatsapp: {
    promotional: ['marketing'],
    transactional: ['utility', 'authentication', 'marketing'],
    service: ['utility', 'marketing'],
  },
  other: {
    promotional: ['promotional'],
    transactional: ['transactional'],
    service: ['service', 'service-explicit', 'service-implicit'],
  },
};

/** The send categories a template of this category may go as, on this channel. */
export function categoriesForTemplate(channel: Channel, templateCategory: TemplateCategory): readonly Category[] {
  return FITS[channel === 'whatsapp' ? 'whatsapp' : 'other'][templateCategory] ?? [];
}

/** True when a message of `category` may use a template of `templateCategory`. */
export function templateCategoryFits(channel: Channel, templateCategory: string, category: Category): boolean {
  if (!(TEMPLATE_CATEGORY_VALUES as readonly string[]).includes(templateCategory)) return false;
  return categoriesForTemplate(channel, templateCategory as TemplateCategory).includes(category);
}
