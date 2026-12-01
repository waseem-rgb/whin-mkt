// WHIN-MKT's own components (kept across `pnpm sync:whin-ui`). Import from '@whinora/whin-ui/mkt';
// styles from '@whinora/whin-ui/mkt.css' (after shell.css).
export { MktLogo } from './brand';
export { MKT_APP_ICONS } from './icons';
// M00-08: an AI agent's proposal in the Inbox (the AI chip, read only).
export { AiProposalChip } from './ai-proposal';
// M02-03: the AI chip (confidence high ≥ 85 %, medium 65–84 %, low < 65 %; Why; Accept / Change / Dismiss; Undo 30 s).
export { AiChip, type AiChipLabels, type AiConfidenceLevel, aiConfidenceLevel } from './ai-chip';
