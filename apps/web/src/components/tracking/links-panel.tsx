'use client';

import { Button, CheckboxField, DataGrid, DateField, EmptyState, Modal, QrFigure, SelectField, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { useEffect, useMemo, useState } from 'react';
import { CopyField } from '@/components/pages/domains-panel';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate, formatDateTime } from '@/i18n/dates';
import { type Grouping, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { codePart, LINK_TONES, type LinkDetail, type LinkOptions, type LinksAnswer, normaliseUtm, svgPicture, type TrackedLink, type UtmCheck, type UtmIssue } from '@/lib/tracking';

type Draft = { brandId: string; campaignId: string; activityId: string; name: string; destination: string; source: string; medium: string; campaign: string; content: string; term: string; expiresAt: string; otherDomainOk: boolean };

/** An end date is sent as the day itself: the API ends it at midnight in the company's time zone (CW7). */
const isoEnd = (day: string) => day;
/** The day (YYYY-MM-DD) of a time in the company's time zone. */
const dayIn = (iso: string, timeZone: string) => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
};

/** The words of one UTM issue ("Facebok" is not an allowed source; did you mean "facebook"?). */
export function useIssueText() {
  const { t } = useI18n();
  return (issue: UtmIssue) => {
    const field = t(`tracking.utm.field.${issue.field.slice(4)}` as MessageKey);
    const text = t(`tracking.utm.issue.${codePart(issue.kind)}` as MessageKey, { field, value: issue.value ?? '' });
    return issue.suggestion ? `${text} ${t('tracking.utm.suggest', { value: issue.suggestion })}` : text;
  };
}

/**
 * M11-03: the short links. One list per campaign (or all), with clicks; a builder from a campaign
 * or one of its activities (its tags filled in), the company's naming rules applied as you type
 * and typos flagged; many at once; each link's QR code, clicks per day, end date and archive.
 */
export function LinksPanel(props: { initial: LinksAnswer; options: LinkOptions; campaignId: string | null; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const [answer, setAnswer] = useState(props.initial);
  const [campaignId, setCampaignId] = useState(props.campaignId ?? '');
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const [making, setMaking] = useState<'one' | 'bulk' | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const n = (value: number) => formatNumber(value, props.grouping);
  const canEdit = answer.canEdit && props.options.brands.length > 0;

  async function reload(next: { campaignId?: string; status?: 'active' | 'archived' } = {}) {
    const campaign = next.campaignId ?? campaignId;
    const state = next.status ?? status;
    const query = new URLSearchParams({ ...(campaign ? { campaignId: campaign } : {}), status: state });
    const result = await api<LinksAnswer>(`/v1/tracking/links?${query.toString()}`);
    if (result.ok) setAnswer(result.data);
  }

  return (
    <div className="tracking-stack tracking-section">
      <div className="tracking-toolbar">
        <SelectField
          label={t('tracking.links.campaign')}
          value={campaignId}
          options={[{ value: '', label: t('tracking.links.allCampaigns') }, ...props.options.campaigns.map((campaign) => ({ value: campaign.id, label: campaign.name }))]}
          onChange={(event) => {
            setCampaignId(event.target.value);
            void reload({ campaignId: event.target.value });
          }}
        />
        <SelectField
          label={t('tracking.links.show')}
          value={status}
          options={[
            { value: 'active', label: t('tracking.links.showActive') },
            { value: 'archived', label: t('tracking.links.showArchived') },
          ]}
          onChange={(event) => {
            const value = event.target.value as 'active' | 'archived';
            setStatus(value);
            void reload({ status: value });
          }}
        />
        {canEdit && (
          <div className="tracking-inline tracking-toolbar-actions">
            <Button icon="add" onClick={() => setMaking('bulk')}>
              {t('tracking.links.bulk')}
            </Button>
            <Button variant="primary" icon="add" onClick={() => setMaking('one')}>
              {t('tracking.links.new')}
            </Button>
          </div>
        )}
      </div>
      <p className="muted">{t('tracking.links.total', { count: n(answer.items.length), clicks: n(answer.totalClicks) })}</p>
      {answer.items.length === 0 ? (
        <EmptyState title={t('tracking.links.emptyTitle')} text={t('tracking.links.emptyText')} />
      ) : (
        <DataGrid
          label={t('tracking.tab.links')}
          rows={answer.items}
          rowKey={(row) => row.id}
          onRowOpen={(row) => setOpenId(row.id)}
          columns={[
            { id: 'name', header: t('tracking.links.name'), value: (row) => row.name, mobile: 'title', sortable: true },
            { id: 'campaign', header: t('tracking.links.campaign'), value: (row) => [row.campaign?.name, row.activity?.name].filter(Boolean).join(' · ') || row.brand.name, mobile: 'subtitle', sortable: true },
            { id: 'short', header: t('tracking.links.short'), value: (row) => row.shortUrl, render: (row) => <bdi dir="ltr">{`/l/${row.code}`}</bdi>, desktopOnly: true },
            { id: 'tags', header: t('tracking.links.tags'), value: (row) => [row.utm.utm_source, row.utm.utm_medium, row.utm.utm_campaign].filter(Boolean).join(' / '), render: (row) => <bdi dir="ltr">{[row.utm.utm_source, row.utm.utm_medium, row.utm.utm_campaign].filter(Boolean).join(' / ')}</bdi>, desktopOnly: true },
            { id: 'clicks', header: t('tracking.links.clicks'), value: (row) => row.clicks, render: (row) => n(row.clicks), align: 'end', sortable: true, mobile: true },
            {
              id: 'status',
              header: t('tracking.links.status'),
              value: (row) => t(`tracking.links.status.${row.status}` as MessageKey),
              render: (row) => (
                <span className="tracking-inline">
                  <StatusChip tone={LINK_TONES[row.status]}>{t(`tracking.links.status.${row.status}` as MessageKey)}</StatusChip>
                  {row.domainCheck === 'other' && <StatusChip tone="warning">{t('tracking.links.otherDomain')}</StatusChip>}
                </span>
              ),
              mobile: true,
            },
            { id: 'expires', header: t('tracking.links.expires'), value: (row) => (row.expiresAt ? formatDate(t, row.expiresAt, props.timeZone) : '—'), desktopOnly: true },
          ]}
        />
      )}
      <p className="muted">{t('tracking.links.attributionNote')}</p>
      {making === 'one' && <LinkBuilder options={props.options} campaignId={campaignId} onClose={() => setMaking(null)} onMade={(link) => {
        setMaking(null);
        void reload();
        setOpenId(link.id);
      }} />}
      {making === 'bulk' && <BulkLinks options={props.options} campaignId={campaignId} onClose={() => setMaking(null)} onMade={() => {
        setMaking(null);
        void reload();
      }} grouping={props.grouping} />}
      {openId && <LinkDetails id={openId} canEdit={answer.canEdit} timeZone={props.timeZone} grouping={props.grouping} onClose={() => setOpenId(null)} onChanged={() => void reload()} />}
    </div>
  );
}

function emptyDraft(options: LinkOptions, campaignId: string): Draft {
  const campaign = options.campaigns.find((item) => item.id === campaignId);
  const brandId = campaign?.brandId ?? options.brands[0]?.id ?? '';
  return { brandId, campaignId, activityId: '', name: '', destination: '', source: '', medium: '', campaign: campaign ? normaliseUtm(campaign.name, options.rules.separator) : '', content: '', term: '', expiresAt: '', otherDomainOk: false };
}

/** Checks the tags against the rules on the server as they are typed (typos, case, separators). */
function useUtmCheck(utm: Record<string, string>) {
  const [check, setCheck] = useState<UtmCheck | null>(null);
  const key = JSON.stringify(utm);
  useEffect(() => {
    if (!utm.source && !utm.medium && !utm.campaign) {
      setCheck(null);
      return;
    }
    let live = true;
    const timer = window.setTimeout(() => {
      void api<UtmCheck>('/v1/tracking/utm/check', { method: 'POST', body: { utm } }).then((result) => {
        if (live && result.ok) setCheck(result.data);
      });
    }, 300);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // The tags as text: a new object with the same tags is no change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return check;
}

function LinkBuilder(props: { options: LinkOptions; campaignId: string; onClose: () => void; onMade: (link: LinkDetail) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const issueText = useIssueText();
  const { rules } = props.options;
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(props.options, props.campaignId));
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);
  const campaigns = props.options.campaigns.filter((campaign) => !campaign.brandId || campaign.brandId === draft.brandId);
  const activities = props.options.campaigns.find((campaign) => campaign.id === draft.campaignId)?.activities ?? [];
  const utm = { source: draft.source, medium: draft.medium, campaign: draft.campaign, content: draft.content, term: draft.term };
  const check = useUtmCheck(utm);
  const outside = problem?.fields.some((field) => field.field === 'destination' && field.code === 'link_other_domain') || draft.otherDomainOk;
  const preview = useMemo(() => {
    try {
      const url = new URL(draft.destination);
      for (const [key, value] of Object.entries(utm)) if (value) url.searchParams.set(`utm_${key}`, value);
      return url.toString();
    } catch {
      return '';
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.destination, draft.source, draft.medium, draft.campaign, draft.content, draft.term]);

  function pickActivity(activityId: string) {
    const activity = activities.find((item) => item.id === activityId);
    if (!activity) {
      setDraft({ ...draft, activityId: '' });
      return;
    }
    setDraft({
      ...draft,
      activityId,
      name: draft.name || activity.name,
      destination: activity.destination ?? draft.destination,
      source: activity.utm.source ?? draft.source,
      medium: activity.utm.medium ?? draft.medium,
      campaign: activity.utm.campaign ?? draft.campaign,
      content: activity.utm.content ?? draft.content,
    });
  }

  async function make() {
    setBusy(true);
    setProblem(null);
    const result = await api<LinkDetail>('/v1/tracking/links', {
      method: 'POST',
      body: {
        brandId: draft.brandId,
        campaignId: draft.campaignId || null,
        activityId: draft.activityId || null,
        name: draft.name,
        destination: draft.destination,
        utm: { source: draft.source, medium: draft.medium, campaign: draft.campaign, content: draft.content || null, term: draft.term || null },
        expiresAt: isoEnd(draft.expiresAt) || null,
        otherDomainOk: draft.otherDomainOk,
      },
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    toast.show({ tone: 'success', message: t('tracking.links.made', { name: result.data.name }) });
    props.onMade(result.data);
  }

  const tag = (value: string) => normaliseUtm(value, rules.separator);
  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('tracking.links.new')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('tracking.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void make()}>
            {t('tracking.links.make')}
          </Button>
        </>
      }
    >
      <div className="tracking-stack">
        <div className="tracking-grid">
          <SelectField label={t('tracking.brand')} required error={errors.brandId} value={draft.brandId} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setDraft({ ...draft, brandId: event.target.value, campaignId: '', activityId: '' })} />
          <SelectField
            label={t('tracking.links.campaign')}
            error={errors.campaignId}
            value={draft.campaignId}
            options={[{ value: '', label: t('tracking.links.noCampaign') }, ...campaigns.map((campaign) => ({ value: campaign.id, label: campaign.name }))]}
            onChange={(event) => {
              const campaign = campaigns.find((item) => item.id === event.target.value);
              setDraft({ ...draft, campaignId: event.target.value, activityId: '', campaign: campaign ? tag(campaign.name) : draft.campaign });
            }}
          />
          {activities.length > 0 && (
            <SelectField
              label={t('tracking.links.activity')}
              help={t('tracking.links.activityHelp')}
              error={errors.activityId}
              value={draft.activityId}
              options={[{ value: '', label: t('tracking.links.noActivity') }, ...activities.map((activity) => ({ value: activity.id, label: activity.name }))]}
              onChange={(event) => pickActivity(event.target.value)}
            />
          )}
        </div>
        <TextField label={t('tracking.links.name')} required maxLength={120} error={errors.name} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        <TextField label={t('tracking.links.destination')} help={t('tracking.links.destinationHelp')} required dir="ltr" error={errors.destination} value={draft.destination} onChange={(event) => setDraft({ ...draft, destination: event.target.value, otherDomainOk: false })} />
        {outside && (
          <div className="tracking-warning" role="alert">
            <p>{t('tracking.links.otherDomainWarning')}</p>
            <CheckboxField label={t('tracking.links.otherDomainOk')} checked={draft.otherDomainOk} onChange={(event) => setDraft({ ...draft, otherDomainOk: event.target.checked })} />
          </div>
        )}
        <div className="tracking-grid">
          <SelectField label={t('tracking.utm.field.source')} required error={errors['utm.source']} value={draft.source} options={[{ value: '', label: t('tracking.utm.choose') }, ...rules.sources.map((value) => ({ value, label: value }))]} onChange={(event) => setDraft({ ...draft, source: event.target.value })} />
          <SelectField label={t('tracking.utm.field.medium')} required error={errors['utm.medium']} value={draft.medium} options={[{ value: '', label: t('tracking.utm.choose') }, ...rules.mediums.map((value) => ({ value, label: value }))]} onChange={(event) => setDraft({ ...draft, medium: event.target.value })} />
          <TextField label={t('tracking.utm.field.campaign')} required dir="ltr" error={errors['utm.campaign']} value={draft.campaign} onChange={(event) => setDraft({ ...draft, campaign: event.target.value })} onBlur={() => setDraft({ ...draft, campaign: tag(draft.campaign) })} />
          <TextField label={t('tracking.utm.field.content')} dir="ltr" error={errors['utm.content']} value={draft.content} onChange={(event) => setDraft({ ...draft, content: event.target.value })} onBlur={() => setDraft({ ...draft, content: tag(draft.content) })} />
          <TextField label={t('tracking.utm.field.term')} dir="ltr" error={errors['utm.term']} value={draft.term} onChange={(event) => setDraft({ ...draft, term: event.target.value })} onBlur={() => setDraft({ ...draft, term: tag(draft.term) })} />
          <DateField label={t('tracking.links.expires')} help={t('tracking.links.expiresHelp')} error={errors.expiresAt} value={draft.expiresAt} onChange={(event) => setDraft({ ...draft, expiresAt: event.target.value })} />
        </div>
        <p className="muted">{t('tracking.utm.rulesNote', { separator: rules.separator })}</p>
        {check && (check.issues.length > 0 || check.similarCampaigns.length > 0) && (
          <ul className="tracking-issues" aria-live="polite">
            {check.issues.map((issue) => (
              <li key={`${issue.field}-${issue.kind}`}>{issueText(issue)}</li>
            ))}
            {check.similarCampaigns.map((similar) => (
              <li key={similar}>{t('tracking.utm.similar', { value: similar })}</li>
            ))}
          </ul>
        )}
        {preview && (
          <p className="muted">
            {t('tracking.links.preview')} <bdi dir="ltr" className="tracking-url">{preview}</bdi>
          </p>
        )}
      </div>
    </Modal>
  );
}

/**
 * Many links at once: one per line ("name, source, medium, content"), sharing the campaign, the
 * campaign tag and the address; or one per activity of the campaign with its own tags.
 */
function BulkLinks(props: { options: LinkOptions; campaignId: string; onClose: () => void; onMade: () => void; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const { rules } = props.options;
  const [draft, setDraft] = useState(() => emptyDraft(props.options, props.campaignId));
  const [lines, setLines] = useState('');
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);
  const campaigns = props.options.campaigns.filter((campaign) => !campaign.brandId || campaign.brandId === draft.brandId);
  const activities = props.options.campaigns.find((campaign) => campaign.id === draft.campaignId)?.activities ?? [];
  const tag = (value: string) => normaliseUtm(value, rules.separator);
  const rows = lines
    .split('\n')
    .map((line) => line.split(',').map((part) => part.trim()))
    .filter((parts) => parts[0]);
  const lineProblems = (problem?.fields ?? []).filter((field) => field.field.startsWith('items.'));

  function fromActivities() {
    setLines(activities.map((activity) => [activity.name, activity.utm.source ?? '', activity.utm.medium ?? '', activity.utm.content ?? ''].join(', ')).join('\n'));
  }

  async function make() {
    setBusy(true);
    setProblem(null);
    const result = await api<{ created: number }>('/v1/tracking/links/bulk', {
      method: 'POST',
      body: {
        brandId: draft.brandId,
        campaignId: draft.campaignId || null,
        destination: draft.destination,
        expiresAt: isoEnd(draft.expiresAt) || undefined,
        otherDomainOk: draft.otherDomainOk,
        items: rows.map(([name, source, medium, content]) => ({ name, utm: { source: tag(source ?? ''), medium: tag(medium ?? ''), campaign: tag(draft.campaign), content: content ? tag(content) : null } })),
      },
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    toast.show({ tone: 'success', message: t('tracking.links.bulkMade', { count: formatNumber(result.data.created, props.grouping) }) });
    props.onMade();
  }

  const lineError = (field: { field: string; message: string }) => {
    const [, index, ...rest] = field.field.split('.');
    return t('tracking.links.bulkLineProblem', { line: Number(index) + 1, field: rest.join('.'), message: field.message });
  };
  const outside = lineProblems.some((field) => field.code === 'link_other_domain') || draft.otherDomainOk;
  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('tracking.links.bulk')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('tracking.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={rows.length === 0} onClick={() => void make()}>
            {t('tracking.links.bulkMake', { count: rows.length })}
          </Button>
        </>
      }
    >
      <div className="tracking-stack">
        <div className="tracking-grid">
          <SelectField label={t('tracking.brand')} required error={errors.brandId} value={draft.brandId} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setDraft({ ...draft, brandId: event.target.value, campaignId: '' })} />
          <SelectField
            label={t('tracking.links.campaign')}
            error={errors.campaignId}
            value={draft.campaignId}
            options={[{ value: '', label: t('tracking.links.noCampaign') }, ...campaigns.map((campaign) => ({ value: campaign.id, label: campaign.name }))]}
            onChange={(event) => {
              const campaign = campaigns.find((item) => item.id === event.target.value);
              setDraft({ ...draft, campaignId: event.target.value, campaign: campaign ? tag(campaign.name) : draft.campaign });
            }}
          />
          <TextField label={t('tracking.utm.field.campaign')} required dir="ltr" value={draft.campaign} onChange={(event) => setDraft({ ...draft, campaign: event.target.value })} onBlur={() => setDraft({ ...draft, campaign: tag(draft.campaign) })} />
          <DateField label={t('tracking.links.expires')} value={draft.expiresAt} onChange={(event) => setDraft({ ...draft, expiresAt: event.target.value })} />
        </div>
        <TextField label={t('tracking.links.destination')} help={t('tracking.links.bulkDestinationHelp')} required dir="ltr" error={errors.destination} value={draft.destination} onChange={(event) => setDraft({ ...draft, destination: event.target.value, otherDomainOk: false })} />
        {outside && (
          <div className="tracking-warning" role="alert">
            <p>{t('tracking.links.otherDomainWarning')}</p>
            <CheckboxField label={t('tracking.links.otherDomainOk')} checked={draft.otherDomainOk} onChange={(event) => setDraft({ ...draft, otherDomainOk: event.target.checked })} />
          </div>
        )}
        <TextAreaField label={t('tracking.links.bulkLines')} help={t('tracking.links.bulkLinesHelp', { sources: rules.sources.join(', '), mediums: rules.mediums.join(', ') })} error={errors.items} rows={6} dir="ltr" value={lines} onChange={(event) => setLines(event.target.value)} />
        {activities.length > 0 && (
          <div className="tracking-inline">
            <Button size="sm" onClick={fromActivities}>
              {t('tracking.links.fromActivities', { count: activities.length })}
            </Button>
          </div>
        )}
        {lineProblems.length > 0 && (
          <ul className="tracking-issues" role="alert">
            {lineProblems.map((field) => (
              <li key={field.field + field.code}>{lineError(field)}</li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

function LinkDetails(props: { id: string; canEdit: boolean; timeZone: string; grouping: Grouping; onClose: () => void; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [link, setLink] = useState<LinkDetail | null>(null);
  const [expires, setExpires] = useState('');
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const n = (value: number) => formatNumber(value, props.grouping);

  useEffect(() => {
    let live = true;
    void api<LinkDetail>(`/v1/tracking/links/${props.id}`).then((result) => {
      if (!live) return;
      if (result.ok) {
        setLink(result.data);
        setExpires(result.data.expiresAt ? dayIn(result.data.expiresAt, props.timeZone) : '');
      } else setProblem(result.problem);
    });
    return () => {
      live = false;
    };
  }, [props.id, props.timeZone]);

  async function change(body: Record<string, unknown>) {
    if (!link) return;
    setBusy(true);
    setProblem(null);
    const result = await api<LinkDetail>(`/v1/tracking/links/${link.id}`, { method: 'PUT', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setLink(result.data);
    toast.show({ tone: 'success', message: t('tracking.links.saved') });
    props.onChanged();
  }

  const errors = fieldErrors(problem);
  return (
    <Modal open onClose={props.onClose} title={link?.name ?? t('tracking.links.loading')} footer={<Button onClick={props.onClose}>{t('tracking.close')}</Button>}>
      {!link ? (
        problem ? <p className="field-error">{problem.message}</p> : <p className="muted">{t('tracking.links.loading')}</p>
      ) : (
        <div className="tracking-stack">
          <div className="tracking-inline">
            <StatusChip tone={LINK_TONES[link.status]}>{t(`tracking.links.status.${link.status}` as MessageKey)}</StatusChip>
            {link.domainCheck === 'other' && <StatusChip tone="warning">{t('tracking.links.otherDomain')}</StatusChip>}
            <span className="muted">{t('tracking.links.clicksCount', { count: n(link.clicks) })}</span>
            {link.lastClickedAt && <span className="muted">{t('tracking.links.lastClick', { at: formatDateTime(t, link.lastClickedAt, props.timeZone) })}</span>}
          </div>
          <CopyField label={t('tracking.links.short')} value={link.shortUrl} />
          <CopyField label={t('tracking.links.target')} value={link.targetUrl} multiline />
          <div className="tracking-qr">
            {link.qrSvg && <QrFigure src={svgPicture(link.qrSvg)} alt={t('tracking.links.qrAlt', { name: link.name })} caption={t('tracking.links.qrCaption')} />}
            {link.qrSvg && (
              <a className="tracking-download" href={svgPicture(link.qrSvg)} download={`qr-${link.code}.svg`}>
                {t('tracking.links.qrDownload')}
              </a>
            )}
          </div>
          <dl className="tracking-facts-list">
            <dt>{t('tracking.links.campaign')}</dt>
            <dd>{[link.campaign?.name, link.activity?.name].filter(Boolean).join(' · ') || '—'}</dd>
            <dt>{t('tracking.brand')}</dt>
            <dd>{link.brand.name}</dd>
            <dt>{t('tracking.links.createdBy')}</dt>
            <dd>{t('tracking.links.createdByValue', { name: link.createdBy ?? '—', at: formatDateTime(t, link.createdAt, props.timeZone) })}</dd>
          </dl>
          <section aria-label={t('tracking.links.daily')}>
            <h3 className="tracking-subhead">{t('tracking.links.daily')}</h3>
            {link.daily.length === 0 ? (
              <p className="muted">{t('tracking.links.noClicks')}</p>
            ) : (
              <ul className="tracking-recent">
                {link.daily.map((day) => (
                  <li key={day.day}>
                    {formatDate(t, `${day.day}T12:00:00Z`, 'UTC')} · {n(day.clicks)}
                  </li>
                ))}
              </ul>
            )}
            <p className="muted">{t('tracking.links.botsNote')}</p>
          </section>
          {props.canEdit && (
            <div className="tracking-stack">
              <div className="tracking-inline tracking-end">
                <DateField label={t('tracking.links.expires')} help={t('tracking.links.expiresHelp')} error={errors.expiresAt} value={expires} onChange={(event) => setExpires(event.target.value)} />
                <Button loading={busy} onClick={() => void change({ expiresAt: isoEnd(expires) || null })}>
                  {t('tracking.links.saveExpiry')}
                </Button>
              </div>
              <div className="tracking-inline">
                {link.status === 'archived' ? (
                  <Button loading={busy} onClick={() => void change({ status: 'active' })}>
                    {t('tracking.links.restore')}
                  </Button>
                ) : (
                  <Button variant="danger" loading={busy} onClick={() => void change({ status: 'archived' })}>
                    {t('tracking.links.archive')}
                  </Button>
                )}
              </div>
              <p className="muted">{t('tracking.links.archiveNote')}</p>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export type { TrackedLink };
