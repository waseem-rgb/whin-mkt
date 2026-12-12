// M26 Personalisation engine as the API sends it.
export type Language = 'en' | 'ar' | 'hi';
export const LANGUAGES: Language[] = ['en', 'ar', 'hi'];
export type Status = 'draft' | 'live' | 'paused' | 'archived';
export const STATUS_TONE = { draft: 'neutral', live: 'success', paused: 'warning', archived: 'neutral' } as const;
export const NEXT_STATUS: Record<Status, Exclude<Status, 'draft'>[]> = { draft: ['live', 'archived'], live: ['paused', 'archived'], paused: ['live', 'archived'], archived: [] };

export type BlockText = { title: string; text: string; button: string | null; url: string | null; imageUrl: string | null };
export type RuleKind = 'clv_band' | 'discount_band' | 'affinity' | 'segment' | 'language' | 'best_channel' | 'next_purchase' | 'default';
export type Rule = { kind: RuleKind; value: string | null };
export type Variant = { id: string; name: string; rule: Rule; content: Partial<Record<Language, BlockText>> };
export type Block = { id: string; brandId: string; key: string; variable: string; name: string; variants: Variant[]; controlPct: number; status: Status; createdAt: string; updatedAt: string };

export type PersonalOptions = {
  brands: { id: string; name: string }[];
  audiences: { id: string; name: string; kind: string }[];
  ruleKinds: RuleKind[];
  ruleValues: Partial<Record<RuleKind, string[]>>;
  can: { edit: boolean; preview: boolean; train: boolean };
};

export type BlockPreview = {
  version: { id: string; name: string; rule: Rule };
  arm: 'personal' | 'control' | 'default';
  reason: { code: 'rule_fits' | 'no_rule_fits' | 'control_group' | 'no_profiling'; rule?: Rule };
  language: Language | null;
  text: BlockText | null;
  person: { profiling: boolean; clvBand: string | null; discountBand: string | null; favourite: string | null; bestChannel: string | null; nextPurchase: string | null; language: Language };
};

/** A rule kind or reason code as a message key part (keys have no underscores). */
export const keyPart = (value: string) => value.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

// M26-02 offers and their slots.
export type OfferKind = 'discount' | 'free_delivery' | 'product' | 'content';
export const OFFER_KINDS: OfferKind[] = ['discount', 'free_delivery', 'product', 'content'];
export type Offer = { id: string; brandId: string; slot: string; slotId: string; name: string; kind: OfferKind; costPct: number; code: string | null; content: Partial<Record<Language, BlockText>>; segmentId: string | null; position: number; status: Status };
export type OfferSlot = { id: string; brandId: string; key: string; variable: string; controlPct: number };
export type SlotLearning = {
  slot: OfferSlot;
  learningMin: number;
  totals: { offerId: string; name: string; costPct: number; shown: number; bought: number; learning: boolean }[];
  contexts: { context: string; offers: { offerId: string; shown: number; bought: number; rate: number | null; expected: number; share: number }[] }[];
};
export type OfferTry = { arm: 'personal' | 'control' | 'default'; context: string | null; offer: { id: string; name: string; code: string | null; costPct: number } | null; language: Language | null; text: BlockText | null };

// M26-03 products and recommendations.
export type Product = { id: string; key: string; name: string; category: string; price: string | null; currency: string | null; marginPct: number | null; stock: number | null; url: string | null; imageUrl: string | null; neverRecommend: boolean; active: boolean; source: 'catalogue' | 'purchases' | 'manual'; practice: boolean };
export type RecoModel = {
  id: string;
  version: number;
  outcome: 'fitted' | 'refused';
  trigger: 'schedule' | 'manual';
  metrics: { buyers: number; products: number; holdout: { judged: number; hitRate: number; baselineHitRate: number } } | null;
  refusal: { code: 'too_few_buyers' | 'too_few_products' | 'model_too_large'; have: number; need: number } | null;
  trainedAt: string;
  trainedBy: string | null;
};
export type RecoOverview = { products: Product[]; settings: { marginWeight: number; controlPct: number }; inUse: number | null; model: RecoModel | null; can: { edit: boolean; train: boolean; contacts: boolean } };
export type Recommended = { key: string; name: string; url: string | null; imageUrl: string | null; price: string | null; currency: string | null; because: string[] };
export type PersonReco = { arm: 'personal' | 'control' | 'default'; fitted: boolean; items: Recommended[] };

// M26-04 placements on websites and apps.
export type PlacementKind = 'banner' | 'popup' | 'product_sort';
export const PLACEMENT_KINDS: PlacementKind[] = ['banner', 'popup', 'product_sort'];
export type Placement = { id: string; brandId: string; name: string; kind: PlacementKind; page: string; blockId: string | null; category: 'promotional' | 'service'; everyDays: number; controlPct: number; status: Status; seen: { people: number; control: number } };

// M26-05 discount ladders.
export type Ladder = { id: string; brandId: string; slot: string; variable: string; name: string; levels: number[]; codes: Record<string, string>; defaultLevel: number; explorePct: number; tolerancePct: number; holdoutPct: number; status: Status };
export type Band = 'high' | 'medium' | 'low' | 'none';
export type Interval = { diff: number; low: number; high: number };
export type BandResult = {
  band: Band;
  levels: { level: number; people: number; bought: number; rate: number | null; uplift: Interval | null }[];
  /** The holdout (always 0%), reported apart from the levels. */
  holdout?: { people: number; bought: number; rate: number | null };
  status: 'chosen' | 'learning';
  chosen: number | null;
  missing: { level: number; have: number; need: number }[];
  savedPoints: number | null;
};
export type LadderResults = { ladder: Ladder; minPerLevel: number; bands: BandResult[] };
export type LadderTry = { level: number; arm: 'personal' | 'control' | 'default'; how: 'holdout' | 'explore' | 'chosen' | 'default'; band: Band; code: string | null };

// M26-06 live email content.
export type LiveKind = 'countdown' | 'stock' | 'weather';
export const LIVE_KINDS: LiveKind[] = ['countdown', 'stock', 'weather'];
export type LiveItem = {
  id: string;
  brandId: string;
  key: string;
  variable: string;
  name: string;
  kind: LiveKind;
  endsAt: string | null;
  productId: string | null;
  product: { name: string; stock: number | null } | null;
  lowAt: number;
  city: string | null;
  caption: Partial<Record<Language, { text: string }>>;
  status: Status;
  opens: number;
  lastOpenedAt: string | null;
};
export type LiveList = { items: LiveItem[]; cities: string[]; practiceWeather: boolean };

// M26-07 decision speed and uplift against control.
export type DecisionKind = 'block' | 'offer' | 'recommendation' | 'page' | 'discount';
export type GroupFigures = { people: number; buyers: number; revenue: number; rate: number | null; revenuePerPerson: number | null };
export type UpliftRow = {
  kind: DecisionKind;
  subjectId: string;
  name: string | null;
  status: 'not_enough_data' | 'proven' | 'not_proven';
  missing: { what: 'personal' | 'control' | 'buyers'; have: number; need: number }[];
  difference: { diff: number; low: number; high: number } | null;
  personal: GroupFigures;
  control: GroupFigures;
};
export type Results = {
  limitMs: number;
  minPeople: number;
  minBuyers: number;
  /** The uplift reads the decisions of this many days. */
  upliftDays?: number;
  kinds: { kind: DecisionKind; count: number; p50: number | null; p95: number | null; p99: number | null; underShare: number | null }[];
  uplift: UpliftRow[];
};
