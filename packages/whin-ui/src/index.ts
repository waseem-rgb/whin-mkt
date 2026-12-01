// @whinora/whin-ui: the WHINERP UI/UX Handbook v1.0 components for WHIN-Finance (UI-02).
// Styles: import '@whinora/whin-ui/tokens.css', then '@whinora/whin-ui/components.css', then
// '@whinora/whin-ui/shell.css' (the application shell, chapter 6).
export { cx, fillIn } from './cx';
export {
  DIRECTIONAL_ICONS,
  FINANCE_APP_ICONS,
  HUES,
  ICON_STROKE,
  ICONS,
  Icon,
  INTERFACE_ICON_NAMES,
  type FinanceAppId,
  type Hue,
  type IconName,
  type IconProps,
} from './icons';
export { UiLabelsProvider, useUiLabels, type UiLabels } from './labels';
export {
  DateInput,
  type DateInputProps,
  formatIsoDate,
  parseTypedDate,
  type UiDateFormat,
  UiDateFormatProvider,
  useUiDateFormat,
} from './components/date-input';
export {
  FloatingList,
  placeFloatingList,
  type FloatingListProps,
} from './components/floating-list';
export { ExchangeRateField, type ExchangeRateFieldProps } from './components/exchange-rate-field';
export { AppIcon, Logo, type LogoProps } from './components/brand';
export {
  Button,
  buttonClass,
  IconButton,
  SegmentedControl,
  type ButtonProps,
  type ButtonSize,
  type ButtonVariant,
  type IconButtonProps,
  type Segment,
} from './components/buttons';
export {
  CellReadOnly,
  CellSelect,
  CheckboxField,
  DateField,
  Field,
  Fieldset,
  FilterSelect,
  MaskedField,
  ReadOnlyField,
  SearchField,
  SelectField,
  TextAreaField,
  TextField,
  TimeField,
  type ControlProps,
  type FieldProps,
  type SelectOption,
} from './components/fields';
export {
  Avatar,
  Badge,
  Chip,
  initialsOf,
  StatusChip,
  TONE_ICONS,
  type Tone,
} from './components/chips';
export {
  Card,
  KpiCard,
  KpiStrip,
  ProgressMeter,
  ColumnChart,
  type ChartColumn,
  type CardProps,
  type MeterTone,
} from './components/cards';
export { panelId, RailLayout, TabPanel, tabId, Tabs, type TabItem } from './components/tabs';
export { ActionsMenu, orderMenuItems, type MenuItem } from './components/actions-menu';
export { ConfirmDialog, Modal, SideSheet } from './components/overlays';
export { Toast, ToastProvider, useToast, type ToastInput } from './components/toast';
export { Coachmark } from './components/coachmark';
export {
  EmptyState,
  ErrorState,
  NoPermission,
  NoResults,
  OfflineNotice,
  Skeleton,
  SupportBanner,
  useOffline,
} from './components/states';
export {
  HistoryList,
  Stepper,
  TaskList,
  TaskRow,
  WorkletGrid,
  WorkletTile,
  type HistoryEntry,
  type Step,
} from './components/process';
export {
  Amount,
  Breadcrumbs,
  FactList,
  PageHeader,
  PageHeaderBelow,
  ProfileHeader,
  type Crumb,
  type Fact,
  type FactItem,
} from './components/page';
export {
  DataGrid,
  sortRows,
  toCsv,
  type DataGridProps,
  type Density,
  type GridColumn,
  type GridSort,
} from './components/data-grid';
export {
  ActionBar,
  DocumentEditor,
  FINANCE_STATUS_TONES,
  FINANCE_STATUSES,
  FinanceStatusChip,
  LinesGrid,
  ListDetail,
  QrFigure,
  TotalsCard,
  type FinanceStatus,
  type LineColumn,
  type TotalsRow,
} from './components/finance';
// M1-0: the parts every sales document form shares.
export {
  AddressSelect,
  DocumentLinesTable,
  SalesHeaderFields,
  TypeaheadField,
  type DocumentLinesLabels,
  type DocumentLineValue,
  type HeaderDateField,
  type HeaderSelectField,
  type TypeaheadOption,
} from './components/sales-docs';
export {
  AppHeader,
  BadgeIconLink,
  BannerPill,
  BottomTabBar,
  AppTile,
  HomeBanner,
  HomeHero,
  TopAppsCard,
  MenuDrawer,
  MenuPill,
  NavRail,
  NavStrip,
  Popover,
  type LauncherEntry,
  type LauncherSection,
  type NavRailGroup,
  type TabBarItem,
} from './components/shell';
// B5 (Module 3, BNK-10): a balance over time (the banking overview's 30-day chart).
export {
  BarChart,
  LineChart,
  type ChartCategory,
  type ChartPoint,
  type ChartProps,
  type ChartSeries,
  type ChartTone,
} from './components/charts';
export {
  BalanceChart,
  type BalanceChartProps,
  type BalancePoint,
} from './components/balance-chart';
// R0 (Module 4, REP-11): what every report page is built from.
export {
  PeriodPicker,
  ReportShell,
  ReportToolbar,
  StatementTable,
  type PeriodPickerProps,
  type PeriodPreset,
  type PeriodValue,
  type ReportShellProps,
  type ReportToolbarProps,
  type StatementColumn,
  type StatementRow,
  type StatementRowKind,
  type StatementTableProps,
} from './components/reports';
// CUS-05: the email and WhatsApp previews of the template editor.
export { ChatBubble, EmailPreview, PreviewButton } from './components/message-preview';

// S1 (Module 7a, AIR-02): the AI suggestion chip and the "please check" mark on a filled field.
export {
  confidenceLevel,
  confidencePercent,
  FieldConfidence,
  SuggestionChip,
  type ConfidenceLevel,
  type SuggestionChipLabels,
} from './components/ai';
// M03 system test (CW8): the CSV cell rule for every export.
export { csvCell, neutraliseCell } from './csv';
