// WHIN-MKT app icons that WHIN-Finance's set does not have (Lucide glyphs, handbook chapter 7).
// Merged into whin-ui's ICONS by patches/0001-mkt-icons.patch, so <Icon>, <AppIcon>, the Menu
// drawer and tiles all accept them.
import { Gift, Globe, Share2, Target, Ticket, ThumbsUp, TrendingUp } from 'lucide-react';

export const MKT_APP_ICONS = {
  'mkt-plan': Target,
  'mkt-website': Globe,
  'mkt-social': Share2,
  'mkt-leads': TrendingUp,
  'mkt-events': Ticket,
  'mkt-loyalty': Gift,
  'mkt-surveys': ThumbsUp,
} as const;
