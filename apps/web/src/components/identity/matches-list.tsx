'use client';

import { Breadcrumbs, Button, Card, ConfirmDialog, EmptyState, PageHeader, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { FOUND_BY_KEYS, type MatchesPage, type MatchPerson, type MatchSuggestion, SIGNAL_KEYS } from '@/lib/identity';

/**
 * Audience › Possible matches (M21-03): pairs of profiles that may be the same person, each with
 * every signal and its points. A person keeps one (merge) or marks them different (dismissed pairs
 * are not suggested again). Nothing merges by itself.
 */
export function MatchesList(props: { page: MatchesPage; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [items, setItems] = useState(props.page.items);
  const [merging, setMerging] = useState<{ match: MatchSuggestion; survivor: MatchPerson; other: MatchPerson } | null>(null);
  const [busy, setBusy] = useState(false);
  const [threshold, setThreshold] = useState(String(props.page.threshold));
  const [thresholdError, setThresholdError] = useState<string | undefined>();
  const canDecide = props.page.canDecide;

  const drop = (id: string) => setItems((before) => before.filter((item) => item.id !== id));

  async function merge() {
    if (!merging) return;
    setBusy(true);
    const result = await api<{ survivorId: string }>(`/v1/identity/matches/${merging.match.id}/merge`, { method: 'POST', body: { survivorId: merging.survivor.id } });
    setBusy(false);
    if (!result.ok) toast.show({ tone: 'error', message: result.problem.message || t('identity.matches.failed') });
    else {
      drop(merging.match.id);
      toast.show({ tone: 'success', message: t('identity.matches.merged', { name: merging.survivor.displayName }) });
      router.refresh();
    }
    setMerging(null);
  }

  async function dismiss(match: MatchSuggestion) {
    const result = await api<{ ok: true }>(`/v1/identity/matches/${match.id}/dismiss`, { method: 'POST' });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message || t('identity.matches.failed') });
    drop(match.id);
    toast.show({ tone: 'success', message: t('identity.matches.dismissed') });
  }

  async function checkNow() {
    setBusy(true);
    const result = await api<{ checked: number; open: number }>('/v1/identity/matches/scan', { method: 'POST' });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message || t('identity.matches.failed') });
    toast.show({ tone: 'success', message: t('identity.matches.checked', { count: result.data.checked }) });
    router.refresh();
  }

  async function saveThreshold() {
    const value = Number(threshold);
    if (!/^\d+$/.test(threshold.trim()) || value < 50 || value > 100) return setThresholdError(t('identity.matches.thresholdInvalid'));
    setThresholdError(undefined);
    const result = await api<{ threshold: number }>('/v1/identity/settings', { method: 'PUT', body: { threshold: value } });
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message || t('identity.matches.failed') });
    toast.show({ tone: 'success', message: t('identity.matches.thresholdSaved') });
    router.refresh();
  }

  const side = (match: MatchSuggestion, person: MatchPerson, other: MatchPerson) => (
    <div className="duplicate-side">
      <Link href={`/audience/${person.id}`}>
        <strong>
          <bdi>{person.displayName}</bdi>
        </strong>
      </Link>
      <span className="muted small" dir="ltr">
        {[person.email, person.phone].filter(Boolean).join(' · ')}
      </span>
      {person.city && <span className="muted small">{person.city}</span>}
      <span className="muted small">{t('identity.matches.created', { date: formatDateTime(t, person.createdAt, props.timeZone), source: person.source })}</span>
      {canDecide && (
        <Button size="sm" onClick={() => setMerging({ match, survivor: person, other })}>
          {t('identity.matches.keep', { name: person.displayName })}
        </Button>
      )}
    </div>
  );

  return (
    <>
      <Breadcrumbs linkAs={Link} items={[{ label: t('contacts.title'), href: '/audience' }, { label: t('identity.matches.title') }]} />
      <PageHeader
        title={t('identity.matches.title')}
        count={items.length}
        subtitle={t('identity.matches.subtitle')}
        actions={
          canDecide ? (
            <Button variant="outline" icon="refresh" loading={busy} onClick={() => void checkNow()}>
              {t('identity.matches.checkNow')}
            </Button>
          ) : undefined
        }
      />
      <Card className="identity-threshold">
        {canDecide ? (
          <div className="identity-threshold-form">
            <TextField
              label={t('identity.matches.threshold')}
              help={t('identity.matches.thresholdHelp')}
              inputMode="numeric"
              value={threshold}
              error={thresholdError}
              onChange={(event) => setThreshold(event.target.value)}
            />
            <Button variant="outline" onClick={() => void saveThreshold()}>
              {t('identity.matches.save')}
            </Button>
          </div>
        ) : (
          <p>{t('identity.matches.thresholdView', { threshold: props.page.threshold })}</p>
        )}
        {props.page.lastScanAt && <p className="muted small">{t('identity.matches.lastCheck', { date: formatDateTime(t, props.page.lastScanAt, props.timeZone) })}</p>}
      </Card>
      {items.length === 0 ? (
        <Card>
          <EmptyState icon="success" title={t('identity.matches.emptyTitle')} text={t('identity.matches.emptyText')} />
        </Card>
      ) : (
        <ul className="duplicate-pairs">
          {items.map((match) => (
            <li key={match.id}>
              <Card>
                <div className="identity-match-head">
                  <StatusChip tone={match.score >= 95 ? 'warning' : 'info'}>{t('identity.matches.score', { score: match.score })}</StatusChip>
                  <span className="muted small">
                    {t(FOUND_BY_KEYS[match.foundBy])} · {t('identity.matches.foundAt', { date: formatDateTime(t, match.updatedAt, props.timeZone) })}
                  </span>
                </div>
                <div className="duplicate-pair">
                  {side(match, match.a, match.b)}
                  {side(match, match.b, match.a)}
                </div>
                <h3 className="identity-why">{t('identity.matches.why')}</h3>
                <ul className="identity-signals">
                  {match.signals.map((signal) => (
                    <li key={signal.code}>
                      <span>{t(SIGNAL_KEYS[signal.code])}</span>
                      <strong dir="ltr">{t('identity.matches.points', { points: signal.points })}</strong>
                    </li>
                  ))}
                </ul>
                <p className="muted small">{t('identity.matches.total', { score: match.score })}</p>
                {canDecide && (
                  <Button size="sm" variant="tertiary" onClick={() => void dismiss(match)}>
                    {t('identity.matches.dismiss')}
                  </Button>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={merging !== null}
        title={t('identity.matches.mergeTitle', { name: merging?.survivor.displayName ?? '' })}
        description={t('identity.matches.mergeText', { name: merging?.survivor.displayName ?? '', other: merging?.other.displayName ?? '' })}
        confirmLabel={t('identity.matches.merge')}
        busy={busy}
        onCancel={() => setMerging(null)}
        onConfirm={() => void merge()}
      />
    </>
  );
}
