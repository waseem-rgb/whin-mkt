// M17-01, M17-02, M17-03: autopilot, send times and scores as the API sends them.
import type { Tone } from '@whinora/whin-ui';

export type Mode = 'autopilot' | 'guided' | 'expert';
export const MODES: readonly Mode[] = ['autopilot', 'guided', 'expert'];
export type ModeInfo = { mode: Mode; own: Mode | null; companyDefault: Mode; paused: boolean };

export type Reason = { code: string; params: Record<string, string | number> };
export type Proposal = {
  id: string;
  seq: number;
  kind: 'segment' | 'campaign' | 'insight';
  action: string;
  title: string;
  detail: Record<string, unknown>;
  reasons: Reason[];
  confidence: string;
  status: 'proposed' | 'approved' | 'skipped' | 'undone' | 'withdrawn';
  edited: boolean;
  inboxRequestId: string | null;
  result: { type: 'segment' | 'campaign'; id: string; created: boolean } | null;
  decidedBy: string | null;
  decidedAt: string | null;
  undoUntil: string | null;
  sample: boolean;
};
export type Outcome = {
  counts: { proposed: number; approved: number; edited: number; skipped: number; undone: number; open: number; made: number };
  results: { proposal: string; type: 'segment' | 'campaign'; id: string; name: string; status: string; members?: number }[];
  summary: Record<string, string>;
  at: string;
};
export type Plan = {
  id: string;
  weekStart: string;
  weekEnd: string;
  trigger: 'schedule' | 'manual';
  status: 'running' | 'ready' | 'failed' | 'skipped';
  code: string | null;
  summary: Record<string, string>;
  confidence: string | null;
  onBehalfOf: string;
  outcome: Outcome | null;
  outcomeAt: string | null;
  createdAt: string;
  sample: boolean;
};
export type AutopilotView = {
  mode: ModeInfo;
  settings: { defaultMode: Mode; paused: boolean; pausedBy: string | null; pausedAt: string | null; planWeekday: number; planHour: number; maxProposals: number; stoControlPercent: number };
  plan: (Plan & { proposals: Proposal[] }) | null;
  history: Plan[];
  can: { configure: boolean; decide: boolean };
};

export const PROPOSAL_TONE: Record<Proposal['status'], Tone> = { proposed: 'warning', approved: 'success', skipped: 'neutral', undone: 'neutral', withdrawn: 'neutral' };

// ------------------------------------------------------------------ send times
export type StoChannel = 'email' | 'whatsapp' | 'sms' | 'push';
export type Rate = { sent: number; opened: number; rate: string | null };
export type SendTimesOverview = {
  controlPercent: number;
  timeZone: string;
  channels: { channel: StoChannel; profiles: number; ready: number; hours: number[]; bestHour: number | null }[];
  lift: { optimised: Rate; control: Rate; points: string | null };
  sends: { id: string; name: string; startedAt: string | null; groups: { contact: number; segment: number; default: number }; optimised: Rate; control: Rate; points: string | null }[];
};
export type ContactSendTimes = { timeZone: string; items: { channel: StoChannel; samples: number; source: 'contact' | 'audience'; localHour: number | null }[] };

// ------------------------------------------------------------------ scores
export type ScoreKind = 'conversion' | 'churn';
export type ScoreReason = { feature: string; value: number; direction: 'up' | 'down' };
export type ScoreModel = {
  id: string;
  version: number;
  method: 'trained' | 'starter';
  trigger: string;
  trainedAt: string;
  trainedBy: string | null;
  nextRetrainOn: string;
  metrics: { examples: number; positives: number; negatives: number; auc: string | null; aucOn: 'holdout' | 'training' | null; baseRate: string | null };
  drift: { level: 'none' | 'moderate' | 'high' | 'unknown'; worst: string | null; people: number; at: string } | null;
  importance: { feature: string; weight: number }[];
};
export type ScoresOverview = {
  items: {
    kind: ScoreKind;
    model: ScoreModel | null;
    bands: { high: number; medium: number; low: number };
    top: { id: string; name: string | null; score: number; band: 'high' | 'medium' | 'low'; reasons: ScoreReason[] }[] | null;
    segment: { id: string; name: string; members: number } | null;
  }[];
  can: { train: boolean; segments: boolean; seeContacts: boolean };
};
export type ContactScores = { profilingConsent: boolean; items: { kind: ScoreKind; score: number; band: 'high' | 'medium' | 'low'; reasons: ScoreReason[]; computedAt: string; model: { method: string; version: number } }[] };

export const BAND_TONE: Record<'high' | 'medium' | 'low', Tone> = { high: 'error', medium: 'warning', low: 'success' };
/** For conversion a high score is good news; for churn it is a warning. */
export const bandTone = (kind: ScoreKind, band: 'high' | 'medium' | 'low'): Tone => (kind === 'churn' ? BAND_TONE[band] : band === 'high' ? 'success' : band === 'medium' ? 'info' : 'neutral');
export const DRIFT_TONE: Record<string, Tone> = { none: 'success', moderate: 'warning', high: 'error', unknown: 'neutral' };

/** "18:00" for an hour of the day. */
export const hourText = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
