'use client';

import { Button, Card, EmptyState, SegmentedControl, SelectField, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { codePart, type SeoAnswer, type SeoPage, type SeoSeverity, type SeoSuggestion, SEVERITY_TONES, type SitesAnswer } from '@/lib/tracking';

type Filter = 'all' | SeoSeverity;

/**
 * M11-05: Website & UTM › SEO. The latest check of the brand's landing pages and website: each page
 * with its issues (severity and a plain fix). "Check now" runs it again (content:edit; at most 3
 * times in 10 minutes). For this app's own landing pages the Content agent suggests a title and
 * description as an AI chip; Accept saves them into the page's draft (publish the page to show them).
 */
export function SeoPanel(props: { sites: SitesAnswer | null; brandId: string; onBrand: (id: string) => void; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const [answer, setAnswer] = useState<SeoAnswer | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');

  const load = useCallback(async () => {
    if (!props.brandId) return;
    const result = await api<SeoAnswer>(`/v1/tracking/seo/${props.brandId}`);
    if (!result.ok) setFailed(result.problem.message || t('tracking.seo.failed'));
    else {
      setFailed(null);
      setAnswer(result.data);
    }
  }, [props.brandId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function check() {
    setChecking(true);
    const result = await api<SeoAnswer>(`/v1/tracking/seo/${props.brandId}/check`, { method: 'POST', body: {} });
    setChecking(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('tracking.seo.failed') });
      return;
    }
    setAnswer(result.data);
    toast.show({ tone: 'success', message: t('tracking.seo.checked', { pages: result.data.check?.pages ?? 0 }) });
  }

  if (!props.sites || props.sites.items.length === 0) return <EmptyState title={t('tracking.overview.noSites')} text={t('tracking.overview.noSitesText')} />;
  const check_ = answer?.check ?? null;
  const pages = (answer?.pages ?? []).filter((page) => filter === 'all' || page.issues.some((issue) => issue.severity === filter));
  return (
    <div className="tracking-stack tracking-section">
      <div className="tracking-toolbar">
        <SelectField label={t('tracking.brand')} value={props.brandId} options={props.sites.items.map((item) => ({ value: item.brand.id, label: item.brand.name }))} onChange={(event) => props.onBrand(event.target.value)} />
        {answer?.canCheck && (
          <div className="tracking-toolbar-actions">
            <Button variant="primary" icon="refresh" onClick={() => void check()} loading={checking}>
              {check_ ? t('tracking.seo.checkAgain') : t('tracking.seo.checkNow')}
            </Button>
          </div>
        )}
      </div>
      {failed && (
        <p className="field-error" role="alert">
          {failed}
        </p>
      )}
      {answer && (
        <Card title={t('tracking.seo.summaryTitle')} titleAs="h2">
          <div className="tracking-stack">
            <p className="muted">
              {t('tracking.seo.what', { pages: formatNumber(answer.hostedPages, props.grouping) })} {answer.hosts.length ? t('tracking.seo.hosts', { hosts: answer.hosts.join(', ') }) : t('tracking.seo.noHosts')}
            </p>
            {check_ ? (
              <>
                <p>{t('tracking.seo.lastCheck', { at: formatDateTime(t, check_.checkedAt, props.timeZone), by: check_.by ?? '—', pages: formatNumber(check_.pages, props.grouping) })}</p>
                <div className="tracking-inline">
                  {(['high', 'medium', 'low'] as const).map((severity) => (
                    <StatusChip key={severity} tone={SEVERITY_TONES[severity]}>
                      {t(`tracking.seo.count.${severity}`, { count: formatNumber(check_[severity], props.grouping) })}
                    </StatusChip>
                  ))}
                </div>
              </>
            ) : (
              <p>{t('tracking.seo.neverChecked')}</p>
            )}
            <p className="muted">{t('tracking.seo.mockNote')}</p>
          </div>
        </Card>
      )}
      {check_ && (
        <>
          <SegmentedControl
            label={t('tracking.seo.show')}
            value={filter}
            onChange={setFilter}
            options={(['all', 'high', 'medium', 'low'] as const).map((value) => ({ value, label: t(`tracking.seo.filter.${value}`) }))}
          />
          {pages.length === 0 ? (
            <p className="muted">{t('tracking.seo.noIssues')}</p>
          ) : (
            pages.map((page) => <SeoPageCard key={page.id} page={page} filter={filter} canSuggest={Boolean(answer?.canSuggest)} grouping={props.grouping} />)
          )}
        </>
      )}
    </div>
  );
}

function SeoPageCard(props: { page: SeoPage; filter: Filter; canSuggest: boolean; grouping: Grouping }) {
  const { t } = useI18n();
  const { page } = props;
  const issues = page.issues.filter((issue) => props.filter === 'all' || issue.severity === props.filter);
  const words = (params: Record<string, string | number>) => Object.fromEntries(Object.entries(params).map(([key, value]) => [key, typeof value === 'number' ? formatNumber(value, props.grouping) : value]));
  return (
    <Card title={page.pageName ?? page.title ?? page.url} titleAs="h3">
      <div className="tracking-stack">
        <div className="tracking-inline">
          <StatusChip tone="neutral">{t(page.source === 'hosted' ? 'tracking.seo.source.hosted' : 'tracking.seo.source.site')}</StatusChip>
          <bdi dir="ltr" className="tracking-url">
            {page.url}
          </bdi>
          {page.editable && page.pageId && <Link href={`/pages/${page.pageId}`}>{t('tracking.seo.openPage')}</Link>}
        </div>
        {page.statusCode >= 200 && page.statusCode < 400 && (
          <dl className="tracking-facts-list">
            <dt>{t('tracking.seo.fact.title')}</dt>
            <dd>{page.title ?? '—'}</dd>
            <dt>{t('tracking.seo.fact.description')}</dt>
            <dd>{page.description ?? '—'}</dd>
            <dt>{t('tracking.seo.fact.size')}</dt>
            <dd>{t('tracking.seo.fact.sizeValue', { kb: formatNumber(page.weightKb, props.grouping), seconds: String(page.loadSeconds) })}</dd>
          </dl>
        )}
        {issues.length === 0 ? (
          <p className="muted">{t('tracking.seo.pageFine')}</p>
        ) : (
          <ul className="tracking-issues">
            {issues.map((issue, index) => (
              <li key={`${issue.code}-${index}`}>
                <StatusChip tone={SEVERITY_TONES[issue.severity]}>{t(`tracking.seo.severity.${issue.severity}`)}</StatusChip>
                <div>
                  <p className="tracking-issue-title">{t(`tracking.seo.issue.${codePart(issue.code)}` as MessageKey, words(issue.params))}</p>
                  <p className="muted">{t(`tracking.seo.fix.${codePart(issue.code)}` as MessageKey, words(issue.params))}</p>
                  {typeof issue.params.links === 'string' && (
                    <p className="muted">
                      <bdi dir="ltr" className="tracking-url">
                        {issue.params.links}
                      </bdi>
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {page.editable && page.pageId && props.canSuggest && <SeoSuggestionChip pageId={page.pageId} />}
      </div>
    </Card>
  );
}

/** The Content agent's title and description for one of our own landing pages (an AI chip). */
export function SeoSuggestionChip(props: { pageId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [suggestion, setSuggestion] = useState<SeoSuggestion | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ title: string; description: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void api<{ items: SeoSuggestion[] }>(`/v1/ai/suggestions?targetType=page_seo&targetId=${encodeURIComponent(props.pageId)}`).then((result) => {
      if (live && result.ok) setSuggestion(result.data.items[0] ?? null);
    });
    return () => {
      live = false;
    };
  }, [props.pageId]);

  async function call(path: string, body: Record<string, unknown> = {}): Promise<SeoSuggestion | null> {
    setBusy(true);
    setProblem(null);
    const result = await api<SeoSuggestion>(path, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem.message || t('tracking.seo.failed'));
      return null;
    }
    return result.data;
  }

  async function decide(action: 'accept' | 'dismiss' | 'undo' | 'change', value?: { title: string; description: string }) {
    if (!suggestion) return;
    const decided = await call(`/v1/ai/suggestions/${suggestion.id}/${action}`, value ? { value } : {});
    if (!decided) return;
    setEditing(null);
    if (decided.status === 'dismissed' || decided.status === 'undone') {
      setSuggestion(null);
      toast.show({ tone: 'info', message: t(decided.status === 'dismissed' ? 'tracking.seo.ai.dismissed' : 'tracking.seo.ai.undone') });
    } else {
      setSuggestion(decided);
      toast.show({ tone: 'success', message: t('tracking.seo.ai.saved') });
    }
  }

  const labels = {
    level: { high: t('tracking.seo.ai.level.high'), medium: t('tracking.seo.ai.level.medium'), low: t('tracking.seo.ai.level.low') },
    why: t('tracking.seo.ai.why'),
    accept: t('tracking.seo.ai.accept'),
    change: t('tracking.seo.ai.change'),
    dismiss: t('tracking.seo.ai.dismiss'),
    accepted: t('tracking.seo.ai.accepted'),
    undoFor: (seconds: number) => t('tracking.seo.ai.undoFor', { seconds }),
  };
  const shown = suggestion && (suggestion.status === 'proposed' || suggestion.undoSecondsLeft > 0);
  const value = suggestion ? (suggestion.status === 'proposed' ? suggestion.proposed : (suggestion.finalValue ?? suggestion.proposed)) : null;

  return (
    <div className="tracking-stack">
      {shown && value ? (
        <AiChip
          title={t('tracking.seo.ai.chipTitle')}
          confidence={suggestion.confidence}
          reasons={suggestion.reasons.map((reason) => t(`tracking.seo.ai.reason.${codePart(reason.code)}` as MessageKey))}
          labels={labels}
          state={suggestion.status === 'proposed' ? 'open' : 'accepted'}
          busy={busy}
          undoSeconds={suggestion.status === 'proposed' ? 30 : suggestion.undoSecondsLeft}
          onAccept={editing === null ? () => void decide('accept') : undefined}
          onChange={() => setEditing({ ...value })}
          onDismiss={() => void decide('dismiss')}
          onUndo={() => void decide('undo')}
        >
          <dl className="tracking-facts-list">
            <dt>{t('tracking.seo.fact.title')}</dt>
            <dd>{value.title}</dd>
            <dt>{t('tracking.seo.fact.description')}</dt>
            <dd>{value.description}</dd>
          </dl>
          {suggestion.status !== 'proposed' && <p className="muted">{t('tracking.seo.ai.publishNote')}</p>}
        </AiChip>
      ) : (
        <div>
          <Button icon="ai" onClick={() => void call(`/v1/tracking/seo/pages/${props.pageId}/suggest`).then((made) => made && setSuggestion(made))} loading={busy}>
            {t('tracking.seo.ai.suggest')}
          </Button>
        </div>
      )}
      {editing && suggestion?.status === 'proposed' && (
        <div className="tracking-stack">
          <TextField label={t('tracking.seo.fact.title')} maxLength={70} value={editing.title} onChange={(event) => setEditing({ ...editing, title: event.target.value })} />
          <TextAreaField label={t('tracking.seo.fact.description')} maxLength={160} value={editing.description} onChange={(event) => setEditing({ ...editing, description: event.target.value })} />
          <div className="tracking-inline">
            <Button variant="primary" size="sm" onClick={() => void decide('change', editing)} loading={busy}>
              {t('tracking.seo.ai.saveChange')}
            </Button>
            <Button size="sm" onClick={() => setEditing(null)} disabled={busy}>
              {t('tracking.cancel')}
            </Button>
          </div>
        </div>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
