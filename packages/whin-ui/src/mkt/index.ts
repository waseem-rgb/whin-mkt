// WHIN-MKT's own components (kept across `pnpm sync:whin-ui`). Import from '@whinora/whin-ui/mkt';
// styles from '@whinora/whin-ui/mkt.css' (after shell.css).
export { MktLogo } from './brand';
export { MKT_APP_ICONS } from './icons';
// M00-08: an AI agent's proposal in the Inbox (the AI chip, read only).
export { AiProposalChip } from './ai-proposal';
// M02-03: the AI chip (confidence high ≥ 85 %, medium 65–84 %, low < 65 %; Why; Accept / Change / Dismiss; Undo 30 s).
export { AiChip, type AiChipLabels, type AiConfidenceLevel, aiConfidenceLevel } from './ai-chip';
// M04-02, M04-03: the marketing calendar grid (month / week, drag or open to move) and a copyable value.
export { CalendarGrid, type CalendarDay, type CalendarEntry, type CalendarGridProps, CopyValue } from './calendar';
// M04-05: an A/B test's variants with their rates, the winner or leader marked in words.
export { VariantResults, type VariantRow } from './variants';
// M05-01, M05-02: a colour with its hex code, a contrast pair in words, asset tiles and the folder tree.
export { AssetGrid, AssetTile, ColourField, ContrastRow, FolderTree, type FolderNode } from './content';
// M05-03: a template on its channel (WhatsApp, SMS, push, email, social post, landing page).
export { type MessageChannel, MessagePreview, type MessagePreviewProps } from './message-preview';
// M09-01: the journey flow canvas (positioned cards, SVG lines, yes / no ports, zoom / fit, keyboard).
export { FLOW_NODE_HEIGHT, FLOW_NODE_WIDTH, FlowCanvas, type FlowCanvasLabels, type FlowCanvasProps, type FlowEdge, type FlowNode, type FlowPort } from './flow-canvas';
