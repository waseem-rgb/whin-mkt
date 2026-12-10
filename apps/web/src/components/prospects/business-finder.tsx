'use client';

import { Button, buttonClass, DataGrid, EmptyState, FilterSelect, PageHeader, StatusChip, SupportBanner, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors, type ApiProblem } from '@/lib/api-client';
import type { FinderStatus, SearchAnswer, SearchResult } from '@/lib/prospects';
import { PlaceName, PlaceRating, PlaceWebsite, PoweredByGoogle } from './place-bits';

type Option = { id: string; name: string };

/**
 * M18-01 (WD-230): Leads › Find businesses. Searches Google Maps (the official Places API) for
 * businesses by kind and area; ticked results are saved as prospects for one brand, with an
 * optional campaign and an owner. Without a Google key on localhost, practice businesses answer.
 */
export function BusinessFinder(props: {
  status: FinderStatus;
  brands: Option[];
  campaigns: (Option & { brandId: string | null })[];
  members: Option[];
  userId: string;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [what, setWhat] = useState('');
  const [where, setWhere] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [answer, setAnswer] = useState<SearchAnswer | null>(null);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searched, setSearched] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [used, setUsed] = useState(props.status.usedToday);
  const [selection, setSelection] = useState<string[]>([]);
  const [brandId, setBrandId] = useState(props.brands.length === 1 ? props.brands[0]!.id : '');
  const [campaignId, setCampaignId] = useState('');
  const [ownerId, setOwnerId] = useState(props.userId);
  const [saving, setSaving] = useState(false);

  const capReached = used >= props.status.dailyCap;

  async function run(pageToken: string | null) {
    setBusy(true);
    setFailed(null);
    const result = await api<SearchAnswer>('/v1/prospects/search', { method: 'POST', body: { what, where, pageToken } });
    setBusy(false);
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setProblems(fields);
      if (!Object.keys(fields).length) setFailed(problemText(result.problem));
      return;
    }
    setProblems({});
    setAnswer(result.data);
    setUsed(result.data.usedToday);
    if (pageToken) setResults((current) => [...current, ...result.data.results.filter((row) => !current.some((old) => old.placeId === row.placeId))]);
    else {
      setResults(result.data.results);
      setSelection([]);
      setSearched([what, where].filter(Boolean).join(", "));
    }
  }

  function problemText(problem: ApiProblem) {
    return problem.message || t('prospects.finder.failed');
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(null);
  }

  async function save() {
    setSaving(true);
    const result = await api<{ saved: number; already: number }>('/v1/prospects', {
      method: 'POST',
      body: { placeIds: selection, brandId: brandId || null, campaignId: campaignId || null, ownerId: ownerId || null, searchText: searched },
    });
    setSaving(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('prospects.finder.saveFailed') });
      return;
    }
    toast.show({ tone: 'success', message: result.data.already ? t('prospects.finder.savedToast', { saved: result.data.saved, already: result.data.already }) : t('prospects.finder.savedToastNew', { saved: result.data.saved }) });
    const chosen = new Set(selection);
    setResults((current) => current.map((row) => (chosen.has(row.placeId) && !row.savedId ? { ...row, savedId: 'saved' } : row)));
    setSelection([]);
  }

  const campaigns = props.campaigns.filter((campaign) => !brandId || !campaign.brandId || campaign.brandId === brandId);
  const header = (
    <PageHeader
      title={t('prospects.finder.title')}
      subtitle={t('prospects.finder.subtitle')}
      actions={
        <>
          <Link className={buttonClass()} href="/leads/prospects">
            {t('prospects.list.open')}
          </Link>
          <Link className={buttonClass()} href="/leads">
            {t('prospects.list.back')}
          </Link>
        </>
      }
    />
  );

  if (props.status.mode === 'off') {
    return (
      <div className="prospects-page">
        {header}
        <EmptyState title={t('prospects.finder.offTitle')} text={t('prospects.finder.offText')} />
      </div>
    );
  }

  return (
    <div className="prospects-page">
      {header}
      {props.status.mode === 'mock' && <SupportBanner tone="warning" title={t('prospects.finder.practiceTitle')} text={t('prospects.finder.practiceText')} />}
      <p className="prospects-rules muted">{t('prospects.finder.rules')}</p>
      <form className="prospects-search" onSubmit={submit}>
        <TextField label={t('prospects.finder.what')} help={t('prospects.finder.whatHint')} value={what} maxLength={100} error={problems.what} onChange={(event) => setWhat(event.target.value)} />
        <TextField label={t('prospects.finder.where')} help={t('prospects.finder.whereHint')} value={where} maxLength={100} error={problems.where} onChange={(event) => setWhere(event.target.value)} />
        <Button type="submit" variant="primary" icon="search" loading={busy} disabled={!props.status.canSearch || capReached}>
          {t('prospects.finder.search')}
        </Button>
      </form>
      <p className="muted">{t('prospects.finder.used', { used, cap: props.status.dailyCap })}</p>
      {capReached && <SupportBanner tone="warning" title={t('prospects.finder.capReached')} text="" />}
      {failed && <SupportBanner tone="warning" title={t('prospects.finder.failed')} text={failed} />}
      {!answer ? (
        <EmptyState title={t('prospects.finder.startTitle')} text={t('prospects.finder.startText')} />
      ) : !results.length ? (
        <EmptyState title={t('prospects.finder.noResultsTitle')} text={t('prospects.finder.noResultsText')} />
      ) : (
        <>
          <DataGrid
            label={t('prospects.finder.title')}
            rows={results}
            rowKey={(row) => row.placeId}
            rowLabel={(row) => row.name}
            selection={props.status.canSearch ? selection : undefined}
            onSelectionChange={props.status.canSearch ? (keys) => setSelection(keys.filter((key) => !results.find((row) => row.placeId === key)?.savedId)) : undefined}
            bulkActions={
              <span className="prospects-bulk">
                {props.brands.length > 1 && (
                  <FilterSelect label={t('prospects.finder.brand')} placeholder={t('prospects.finder.chooseBrand')} value={brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
                )}
                <FilterSelect label={t('prospects.finder.campaign')} placeholder={t('prospects.finder.noCampaign')} value={campaignId} options={campaigns.map((campaign) => ({ value: campaign.id, label: campaign.name }))} onChange={(event) => setCampaignId(event.target.value)} />
                <FilterSelect label={t('prospects.finder.owner')} placeholder={t('prospects.finder.choose')} value={ownerId} options={props.members.map((member) => ({ value: member.id, label: member.name }))} onChange={(event) => setOwnerId(event.target.value)} />
                <Button variant="primary" loading={saving} disabled={!selection.length || (props.brands.length > 1 && !brandId)} onClick={() => void save()}>
                  {t('prospects.finder.saveCount', { count: selection.length })}
                </Button>
              </span>
            }
            columns={[
              { id: 'name', header: t('prospects.col.name'), value: (row) => row.name, render: (row) => <PlaceName place={row} />, mobile: 'title' },
              { id: 'category', header: t('prospects.col.category'), value: (row) => row.category ?? '', mobile: 'subtitle' },
              { id: 'address', header: t('prospects.col.address'), value: (row) => row.address ?? '', mobile: true },
              { id: 'phone', header: t('prospects.col.phone'), value: (row) => row.phone ?? '', render: (row) => <span dir="ltr" className="prospect-phone">{row.phone ?? ''}</span>, mobile: true },
              { id: 'website', header: t('prospects.col.website'), value: (row) => row.website ?? '', render: (row) => <PlaceWebsite url={row.website} />, desktopOnly: true },
              { id: 'rating', header: t('prospects.col.rating'), value: (row) => row.rating ?? 0, render: (row) => <PlaceRating place={row} />, align: 'end', desktopOnly: true },
              { id: 'saved', header: t('prospects.col.status'), value: (row) => (row.savedId ? t('prospects.finder.saved') : ''), render: (row) => (row.savedId ? <StatusChip tone="success">{t('prospects.finder.saved')}</StatusChip> : null), mobile: true },
            ]}
          />
          <PoweredByGoogle />
          {answer.nextPageToken && (
            <div className="prospects-more">
              <Button loading={busy} disabled={capReached} onClick={() => void run(answer.nextPageToken)}>
                {t('prospects.finder.more')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
