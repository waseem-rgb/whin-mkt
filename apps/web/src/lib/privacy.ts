// M01-02, M01-08, M01-05: the import, preference-centre and rights-request shapes the API answers.
import type { Tone } from '@whinora/whin-ui';
import type { Locale } from '@/i18n/locale-basics';
import type { ConsentState, Purpose } from './contacts';

export type ImportBasis = 'none' | 'file' | 'column';
export type ImportCounts = { create: number; update: number; skip: number; erased: number; marketable: number; notMarketable: number; consentRecords: number };
export type ImportSummary = {
  id: string;
  fileName: string;
  format: 'csv' | 'xlsx';
  status: 'draft' | 'completed' | 'discarded';
  rowCount: number;
  headings: string[];
  mapping: Record<string, string>;
  counts: Partial<ImportCounts>;
  createdBy: string;
  createdAt: string;
  completedAt: string | null;
};
export type UploadedImport = ImportSummary & { sampleRows: string[][]; suggested: Record<string, string> };
export type RowError = { row: number; column: string | null; code: string; message: string };
export type PreviewRow = {
  row: number;
  action: 'create' | 'update' | 'skip' | 'erased';
  displayName: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  city: string | null;
  country: string | null;
  language: Locale;
  tags: string[];
  consents: { purpose: Purpose; status: 'given' | 'withdrawn' }[];
};
export type ImportPreview = { errors: RowError[]; errorCount: number; counts: ImportCounts; preview: PreviewRow[] };

export const IMPORT_FIELD_TARGETS = ['firstName', 'lastName', 'displayName', 'email', 'phone', 'whatsapp', 'language', 'city', 'country', 'companyName', 'tags', 'brand'] as const;

export type PreferencePage = {
  companyId: string;
  companyName: string;
  brand: { id: string; name: string };
  language: Locale;
  greetingName: string | null;
  maskedEmail: string | null;
  purposes: { purpose: Purpose; status: ConsentState | null }[];
  noticeUrl: string | null;
};

export const REQUEST_TYPES = ['access', 'correction', 'erasure', 'objection', 'withdrawal'] as const;
export type RightsRequestType = (typeof REQUEST_TYPES)[number];
export const RECEIVED_VIA = ['email', 'phone', 'in_person', 'letter', 'other'] as const;
export type RightsRequest = {
  id: string;
  number: number;
  contact: { id: string; displayName: string; erased: boolean };
  type: RightsRequestType;
  receivedVia: string;
  details: string | null;
  /** M01 system test MF-4: a preference-page request waits for the person's confirmation (or a staff identity check). */
  status: 'awaiting_confirmation' | 'needs_identity_check' | 'new' | 'in_progress' | 'completed' | 'rejected';
  outcome: string | null;
  receivedAt: string;
  /** Empty until the request is confirmed (the clock starts then). */
  dueOn: string | null;
  due: 'not_started' | 'overdue' | 'due_soon' | 'on_time' | 'closed';
  confirmedAt: string | null;
  completedAt: string | null;
  acknowledgedAt: string | null;
  inboxRequestId: string | null;
  recordedBy: string | null;
  sample: boolean;
};
export type RequestDetail = { request: RightsRequest; history: { event: string; note: string | null; actor: string | null; at: string }[] };

export const STATUS_TONES: Record<RightsRequest['status'], Tone> = { awaiting_confirmation: 'warning', needs_identity_check: 'warning', new: 'info', in_progress: 'warning', completed: 'success', rejected: 'neutral' };
export const DUE_TONES: Record<RightsRequest['due'], Tone> = { not_started: 'neutral', overdue: 'error', due_soon: 'warning', on_time: 'neutral', closed: 'neutral' };
/** The person has not confirmed yet: nothing may be exported or erased. */
export const unconfirmed = (request: Pick<RightsRequest, 'status'>) => request.status === 'awaiting_confirmation' || request.status === 'needs_identity_check';
export const part = (code: string) => code.replaceAll('_', '-');
