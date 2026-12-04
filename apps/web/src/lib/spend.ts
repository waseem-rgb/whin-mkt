// M03-04, M03-03: Budget & spend — the shapes the API returns and small helpers.
import type { Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';

export type SpendSourceName = 'builtin' | 'finance';
export type SyncState = { status: 'pending' | 'synced' | 'failed'; reason: string | null; syncedAt: string | null; financeId: string | null } | null;
export type Target = { planId: string; planName: string; planStatus: string; slotId: string; lineId: string; period: string; campaignName: string; channel: string; amount: string; code: string };
export type LineTotals = Target & { budget: string; committed: string; actual: string; remaining: string; sync: SyncState };
export type GroupTotals = { key: string; budget: string; committed: string; actual: string; remaining: string; removed?: boolean };
/** MF-1: spend tagged to lines a change request removed (null: none). */
export type RemovedLines = { key: string; removed: true; budget: string; committed: string; actual: string; remaining: string; count: number } | null;
export type PlanTotals = {
  planId: string;
  currency: string;
  source: SpendSourceName;
  refreshedAt: string | null;
  budget: string;
  committed: string;
  actual: string;
  remaining: string;
  byLine: LineTotals[];
  removedLines: RemovedLines;
  byQuarter: GroupTotals[];
  byChannel: GroupTotals[];
  untagged: { committed: string; actual: string };
};
export type SourceView = {
  source: SpendSourceName;
  financeConnected: boolean;
  refreshedAt: string | null;
  refreshStatus: 'never' | 'ok' | 'failed';
  refreshReason: string | null;
  can: { switchSource: boolean; refresh: boolean; edit: boolean };
};
export type Overview = SourceView & {
  currency: string;
  plans: { id: string; name: string; status: string; startsOn: string; endsOn: string }[];
  plan: PlanTotals | null;
  targets: Target[];
};
export type Entry = {
  id: string;
  date: string;
  amount: string;
  currency: string;
  original: { currency: string; amount: string | null; rateNote: string | null } | null;
  vendor: string;
  description: string;
  channel: string | null;
  planId: string | null;
  slotId: string | null;
  line: { planName: string; campaignName: string; channel: string; period: string; code: string } | null;
  status: 'committed' | 'actual';
  receipt: { id: string; fileName: string; contentType: string; size: number } | null;
  imported: boolean;
  /** From an ad platform's daily sync (M13-01): read-only here. */
  synced?: boolean;
  sample: boolean;
  createdBy: string;
  createdAt: string;
  counted: boolean;
};
export type UntaggedItem = { origin: 'entry' | 'finance'; id: string; date: string; amount: string; currency: string; vendor: string; reference: string; kind: string; status: 'committed' | 'actual'; financeStatus: string | null; costCentreCode: string | null; removedLine?: boolean };

export const SYNC_TONE: Record<string, Tone> = { synced: 'success', pending: 'info', failed: 'error', none: 'neutral' };
export const syncKey = (status: string) => `spend.sync.${status}` as MessageKey;
export const reasonKey = (reason: string | null) => `spend.reason.${(reason ?? 'not_reachable').replace(/_(\w)/g, (_m, c: string) => c.toUpperCase())}` as MessageKey;
export const KNOWN_REASONS = ['not_reachable', 'amount_not_exact', 'finance_refused', 'not_connected', 'credential_rejected', 'budget_not_found', 'not_configured', 'permission_missing'];
export const lineLabel = (target: Pick<Target, 'campaignName' | 'period'> & { channelText: string }) => `${target.period} · ${target.campaignName} · ${target.channelText}`;

/** A file as base64 (without the data: prefix). */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
