// The one icon registry (handbook chapter 7): Lucide (lucide-react 1.57.0, ISC licence, bundled
// locally), stroke 1.9. Screens name icons by meaning (<Button icon="add">), never by glyph, so a
// glyph changes here in one place. No other icon set is used anywhere in the app.
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Banknote,
  Bell,
  BellRing,
  BookOpen,
  Building,
  Building2,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleMinus,
  CircleX,
  ClipboardList,
  Clock3,
  Columns2,
  Columns3,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck,
  FileCheck2,
  FileMinus,
  FileText,
  Folder,
  FolderOpen,
  GripVertical,
  HandCoins,
  History,
  House,
  Inbox,
  Info,
  Landmark,
  LayoutGrid,
  List,
  ListChecks,
  ListFilter,
  ListTree,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Megaphone,
  Menu,
  MessageCircle,
  Monitor,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Pencil,
  Percent,
  Phone,
  Plus,
  Printer,
  Receipt,
  ReceiptText,
  RefreshCw,
  Repeat,
  Rows3,
  Save,
  Scale,
  Search,
  SearchX,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Store,
  Sun,
  Trash2,
  TriangleAlert,
  Truck,
  Type,
  Undo2,
  Upload,
  UserRound,
  Users,
  UsersRound,
  Wallet,
  WifiOff,
  Workflow,
  X,
  type LucideIcon,
  createLucideIcon,
} from 'lucide-react';

/**
 * AI-07: the assistant's own mark (not a Lucide glyph): a speech bubble holding a "W" drawn as a
 * small chart line, "ask your books". Built with Lucide's own factory so it takes the same size,
 * stroke, rounding and currentColor as every other icon. It points nowhere, so it is not mirrored.
 */
const AssistantMark = createLucideIcon('whin-assistant', [
  [
    'path',
    {
      d: 'M7 3h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4h-5.5L7 21v-4a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4z',
      key: 'bubble',
    },
  ],
  ['path', { d: 'M7.5 8.5 9.75 13 12 9.5l2.25 3.5 2.25-4.5', key: 'w' }],
]);
import { cx } from './cx';
import { MKT_APP_ICONS } from './mkt/icons';

/** Interface icons: the handbook's names (chapter 7), then the few Finance screens add. */
const INTERFACE_ICONS = {
  menu: Menu,
  search: Search,
  inbox: Inbox,
  bell: Bell,
  home: House,
  clock: Clock3,
  team: Users,
  close: X,
  star: Star,
  recent: History,
  signout: LogOut,
  security: ShieldCheck,
  next: ChevronRight,
  prev: ChevronLeft,
  help: CircleHelp,
  app: LayoutGrid,
  add: Plus,
  edit: Pencil,
  delete: Trash2,
  export: Download,
  upload: Upload,
  filter: ListFilter,
  more: Ellipsis,
  columns: Columns3,
  density: Rows3,
  submit: Send,
  check: Check,
  lock: Lock,
  calendar: CalendarDays,
  back: ArrowLeft,
  up: ChevronUp,
  down: ChevronDown,
  sort: ChevronsUpDown,
  'sort-asc': ArrowUp,
  'sort-desc': ArrowDown,
  success: CircleCheck,
  warning: TriangleAlert,
  error: CircleX,
  info: Info,
  neutral: CircleDashed,
  save: Save,
  cancel: CircleMinus,
  undo: Undo2,
  refresh: RefreshCw,
  view: Eye,
  hide: EyeOff,
  copy: Copy,
  print: Printer,
  external: ExternalLink,
  forward: ArrowRight,
  first: ChevronFirst,
  last: ChevronLast,
  alert: CircleAlert,
  date: CalendarCheck,
  time: CalendarClock,
  mail: Mail,
  phone: Phone,
  location: MapPin,
  building: Building,
  person: UserRound,
  document: FileText,
  empty: FolderOpen,
  'no-results': SearchX,
  offline: WifiOff,
  drag: GripVertical,
  announce: Megaphone,
  'bell-ring': BellRing,
  // S1 (Module 7a, AIR-02): marks what an AI suggestion made.
  ai: Sparkles,
  // AI-07: the assistant itself (header Ask button, floating Ask button, side sheet).
  assistant: AssistantMark,
  // Finance additions (nearest Lucide glyph for what the v3 screens drew by hand).
  settings: Settings,
  percent: Percent,
  preferences: SlidersHorizontal,
  text: Type,
  folder: Folder,
  list: List,
  branch: Building2,
  delivery: Truck,
  split: Columns2,
  comment: MessageCircle,
  attach: Paperclip,
  'panel-close': PanelLeftClose,
  'panel-open': PanelLeftOpen,
  'theme-light': Sun,
  'theme-dark': Moon,
  'theme-system': Monitor,
} as const satisfies Record<string, LucideIcon>;

/** Finance app icons (ui-guidelines §3); the nearest Lucide glyph where the table's is missing. */
const APP_ICONS = {
  customers: UsersRound,
  quotes: FileText,
  'sales-orders': ClipboardList,
  'delivery-notes': Truck,
  invoices: ReceiptText,
  'recurring-invoices': Repeat,
  'payments-received': HandCoins,
  'credit-notes': FileMinus,
  vendors: Store,
  'purchase-orders': ClipboardList,
  bills: Receipt,
  expenses: Wallet,
  'payments-made': HandCoins,
  'vendor-credits': FileMinus,
  items: Package,
  'bank-accounts': Landmark,
  reconciliation: ListChecks,
  'bank-rules': Workflow,
  'chart-of-accounts': ListTree,
  journals: BookOpen,
  'opening-balances': Scale,
  'transaction-locking': Lock,
  'pay-runs': Banknote,
  employees: Users,
  payslips: FileText,
  'final-settlements': FileCheck,
  'tax-returns': CalendarCheck,
  'e-invoices': FileCheck2,
  'e-way-bills': Truck,
  reports: ChartColumn,
  'users-roles': ShieldCheck,
  'import-data': Upload,
  'audit-log': History,
} as const satisfies Record<string, LucideIcon>;

export const ICONS = { ...INTERFACE_ICONS, ...APP_ICONS, ...MKT_APP_ICONS } as const;
export type IconName = keyof typeof ICONS;
export const INTERFACE_ICON_NAMES = Object.keys(INTERFACE_ICONS) as IconName[];

/** Icons that point along the reading direction: mirrored in Arabic (handbook §7, §11). */
export const DIRECTIONAL_ICONS: ReadonlySet<IconName> = new Set<IconName>([
  'next',
  'prev',
  'back',
  'forward',
  'first',
  'last',
  'undo',
  'panel-close',
  'panel-open',
]);

export const ICON_STROKE = 1.9;

export type IconProps = {
  name: IconName;
  /** 16 inline and small tiles, 18 in buttons, 20 in app tiles, 26 in large tiles. */
  size?: number;
  /** Only when the icon is the only content: its accessible name. Otherwise it is hidden. */
  label?: string;
  className?: string;
};

export function Icon({ name, size = 16, label, className }: IconProps) {
  const Glyph = ICONS[name];
  return (
    <Glyph
      size={size}
      strokeWidth={ICON_STROKE}
      className={cx('icon', DIRECTIONAL_ICONS.has(name) && 'icon-dir', className)}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
      focusable="false"
    />
  );
}

/** The eight app hue families (handbook §2): pick by meaning. */
export const HUES = [
  'blue',
  'green',
  'teal',
  'amber',
  'rose',
  'violet',
  'indigo',
  'slate',
] as const;
export type Hue = (typeof HUES)[number];

/** Each Finance app's icon and hue (ui-guidelines §3), for the Menu, tiles and task rows. */
export const FINANCE_APP_ICONS = {
  home: { icon: 'home', hue: 'blue' },
  inbox: { icon: 'inbox', hue: 'blue' },
  customers: { icon: 'customers', hue: 'blue' },
  quotes: { icon: 'quotes', hue: 'indigo' },
  'sales-orders': { icon: 'sales-orders', hue: 'indigo' },
  'delivery-notes': { icon: 'delivery-notes', hue: 'indigo' },
  invoices: { icon: 'invoices', hue: 'amber' },
  'recurring-invoices': { icon: 'recurring-invoices', hue: 'amber' },
  'payments-received': { icon: 'payments-received', hue: 'green' },
  'credit-notes': { icon: 'credit-notes', hue: 'rose' },
  vendors: { icon: 'vendors', hue: 'blue' },
  'purchase-orders': { icon: 'purchase-orders', hue: 'indigo' },
  bills: { icon: 'bills', hue: 'amber' },
  expenses: { icon: 'expenses', hue: 'amber' },
  'payments-made': { icon: 'payments-made', hue: 'green' },
  'vendor-credits': { icon: 'vendor-credits', hue: 'rose' },
  items: { icon: 'items', hue: 'teal' },
  'bank-accounts': { icon: 'bank-accounts', hue: 'teal' },
  reconciliation: { icon: 'reconciliation', hue: 'teal' },
  'bank-rules': { icon: 'bank-rules', hue: 'teal' },
  'chart-of-accounts': { icon: 'chart-of-accounts', hue: 'violet' },
  journals: { icon: 'journals', hue: 'violet' },
  'opening-balances': { icon: 'opening-balances', hue: 'violet' },
  'transaction-locking': { icon: 'transaction-locking', hue: 'slate' },
  'pay-runs': { icon: 'pay-runs', hue: 'amber' },
  employees: { icon: 'employees', hue: 'violet' },
  payslips: { icon: 'payslips', hue: 'amber' },
  'final-settlements': { icon: 'final-settlements', hue: 'amber' },
  'tax-returns': { icon: 'tax-returns', hue: 'green' },
  'e-invoices': { icon: 'e-invoices', hue: 'green' },
  'e-way-bills': { icon: 'e-way-bills', hue: 'green' },
  reports: { icon: 'reports', hue: 'amber' },
  settings: { icon: 'settings', hue: 'slate' },
  'users-roles': { icon: 'users-roles', hue: 'slate' },
  'import-data': { icon: 'import-data', hue: 'slate' },
  'audit-log': { icon: 'audit-log', hue: 'slate' },
} as const satisfies Record<string, { icon: IconName; hue: Hue }>;
export type FinanceAppId = keyof typeof FINANCE_APP_ICONS;
