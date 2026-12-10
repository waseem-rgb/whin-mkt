// M18-01 (WD-230): the Google Maps business finder and saved prospects (GET/POST /v1/prospects…).
import type { MessageKey } from '@/i18n/catalogue';

export type Place = {
  placeId: string;
  name: string;
  category: string | null;
  address: string | null;
  phone: string | null;
  website: string | null;
  rating: number | null;
  ratings: number | null;
  mapsUrl: string | null;
};

export type FinderStatus = { mode: 'google' | 'mock' | 'off'; dailyCap: number; usedToday: number; canSearch: boolean };
export type SearchResult = Place & { savedId: string | null };
export type SearchAnswer = { provider: 'google' | 'mock'; results: SearchResult[]; nextPageToken: string | null; usedToday: number; dailyCap: number };

export const PROSPECT_STATUSES = ['new', 'contacted', 'interested', 'not_interested', 'do_not_contact', 'converted'] as const;
export type ProspectStatus = (typeof PROSPECT_STATUSES)[number];

export type Prospect = {
  id: string;
  placeId: string;
  provider: 'google' | 'mock';
  brand: { id: string; name: string } | null;
  campaign: { id: string; name: string } | null;
  owner: { id: string; name: string } | null;
  status: ProspectStatus;
  leadId: string | null;
  notes: string | null;
  searchText: string | null;
  createdAt: string;
  place: Place | null;
};
export type ProspectList = { items: Prospect[]; total: number; page: number; pageSize: number; mode: FinderStatus['mode'] };

const STATUS_KEYS: Record<ProspectStatus, MessageKey> = {
  new: 'prospects.status.new',
  contacted: 'prospects.status.contacted',
  interested: 'prospects.status.interested',
  not_interested: 'prospects.status.notInterested',
  do_not_contact: 'prospects.status.doNotContact',
  converted: 'prospects.status.converted',
};
export const statusKey = (status: ProspectStatus): MessageKey => STATUS_KEYS[status];
export const STATUS_TONES: Record<ProspectStatus, 'success' | 'warning' | 'error' | 'info' | 'neutral'> = {
  new: 'info',
  contacted: 'neutral',
  interested: 'success',
  not_interested: 'neutral',
  do_not_contact: 'error',
  converted: 'success',
};
