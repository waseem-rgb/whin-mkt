// M07-04: the shapes the Conversations endpoints answer (the shared inbox for WhatsApp and SMS replies).
import type { Tone } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';

export type ConversationChannel = 'whatsapp' | 'sms';
export type ServiceWindow = { open: boolean; closesAt: string | null; minutesLeft: number };

export type ConversationSummary = {
  id: string;
  brand: { id: string; name: string };
  channel: ConversationChannel;
  phone: string;
  contact: { id: string; name: string } | null;
  /** A known contact this role may not see (CW-3). */
  contactHidden?: boolean;
  status: 'open' | 'closed';
  assignedTo: { id: string; name: string } | null;
  tags: string[];
  lastMessageAt: string;
  lastInboundAt: string | null;
  unread: number;
  window: ServiceWindow | null;
  preview: { direction: 'in' | 'out'; kind: string; text: string | null } | null;
};

export type ConversationList = { items: ConversationSummary[]; counts: { open: number; mine: number; unassigned: number; unread: number }; tags: string[] };

export type ThreadItem =
  | { type: 'in'; id: string; at: string; kind: string; text: string | null; mediaType: string | null; keyword: string | null }
  | { type: 'out'; id: string; at: string; kind: string; text: string | null; status: string; failure: string | null; reasons: string[]; by: string | null; broadcast: { id: string; name: string } | null; template: string | null }
  | { type: 'note'; id: string; at: string; text: string | null; by: string };

export type PipelineRecord = {
  id: string;
  kind: 'lead' | 'task';
  title: string;
  note: string | null;
  status: string;
  owner: { id: string; name: string } | null;
  dueOn: string | null;
  system: 'built_in' | 'crm';
  crmId: string | null;
  createdAt: string;
  createdBy: string;
};

export type ConversationDetail = ConversationSummary & {
  closedAt: string | null;
  closedBy: string | null;
  items: ThreadItem[];
  records: PipelineRecord[];
  can: { manage: boolean; reply: boolean; draft: boolean; createRecords: boolean; seeText: boolean };
};

export type ReplyOptions = {
  channel: ConversationChannel;
  window: ServiceWindow | null;
  category: string;
  templates: { name: string; language: string; category: string; label: string; text: string }[];
  dltTemplates: { id: string; label: string; text: string }[];
  dltRequired?: boolean;
};

export type ReplyAnswer = {
  result: { messageId: string; status: string; failure: string | null; decision: string; reasons: { code: string; outcome: string; message: string }[]; cost: unknown };
  conversation: ConversationDetail;
};

export type ReplyDraft = { text: string; language: string; confidence: string; reasons: string[]; callId: string; agentName: string; window: ServiceWindow | null };

export const CONVERSATION_VIEWS = ['all', 'unassigned', 'mine'] as const;
export const OUT_TONE: Record<string, Tone> = { blocked: 'error', queued: 'neutral', sent: 'info', delivered: 'success', read: 'success', failed: 'error' };
export const channelLabelKey = (channel: string) => `conversations.channel.${channel}` as MessageKey;
export const outStatusKey = (status: string) => `conversations.out.${status}` as MessageKey;
export const draftReasonKey = (code: string) => `conversations.draftReason.${code.replace(/_/g, '-')}` as MessageKey;
export const recordStatusKey = (status: string) => `conversations.recordStatus.${status}` as MessageKey;

/** "3 h 20 min" style parts of the time left in the WhatsApp window. */
export function windowParts(minutesLeft: number): { hours: number; minutes: number } {
  return { hours: Math.floor(minutesLeft / 60), minutes: minutesLeft % 60 };
}
