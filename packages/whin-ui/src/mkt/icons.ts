// WHIN-MKT app icons that WHIN-Finance's set does not have (Lucide glyphs, handbook chapter 7).
// Merged into whin-ui's ICONS by patches/0001-mkt-icons.patch, so <Icon>, <AppIcon>, the Menu
// drawer and tiles all accept them.
import { createLucideIcon, Gift, Globe, Share2, Target, Ticket, ThumbsUp, TrendingUp } from 'lucide-react';

/**
 * WHIN-MKT's own AI mark (owner, 10 Dec 2026: "the sparkle looks generic"): a hexagon cell holding a
 * small rising network: insight that grows results. Lucide grid and stroke, so it sits with the set.
 * Overrides Finance's "ai" sparkle (MKT icons are merged last), on every AI chip, button and card.
 */
export const WhinAiMark = createLucideIcon('whin-mkt-ai', [
  ['path', { d: 'M12 2.5 20.5 7.25v9.5L12 21.5l-8.5-4.75v-9.5z', key: 'cell' }],
  ['path', { d: 'm7.5 15.5 3-3 2.5 2.5 3-3.5', key: 'rise' }],
  ['circle', { cx: '15.25', cy: '8', r: '0.45', key: 'peak' }],
]);

export const MKT_APP_ICONS = {
  ai: WhinAiMark,
  'mkt-plan': Target,
  'mkt-website': Globe,
  'mkt-social': Share2,
  'mkt-leads': TrendingUp,
  'mkt-events': Ticket,
  'mkt-loyalty': Gift,
  'mkt-surveys': ThumbsUp,
} as const;
