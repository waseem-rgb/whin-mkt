'use client';

import { Button, Card, EmptyState, SelectField, StatusChip, TextAreaField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { CopyField } from '@/components/pages/domains-panel';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { type Grouping, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type BannerAnswer, codePart, INSTALL_TONES, type SitesAnswer, type TrackedSite } from '@/lib/tracking';
import { BannerEditor } from './banner-editor';

const REFRESH_MS = 15_000;

/**
 * M11-01 / M11-02: Settings › Website tracking. Per brand: the one-line script (the same script as
 * the pop-ups), "Check install" (WD-131: no call to the site; it looks for the script's own hits),
 * the live "last seen", the domains allowed to send hits, the country's rules (consent, retention)
 * and the cookie banner with its preview. content:view reads; content:edit changes the install;
 * notices:manage changes the banner.
 */
export function WebsiteTrackingSettings(props: { initial: SitesAnswer; banner: BannerAnswer | null; brandId: string | null; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const [answer, setAnswer] = useState(props.initial);
  const [brandId, setBrandId] = useState(props.brandId ?? props.initial.items[0]?.brand.id ?? '');
  const [banner, setBanner] = useState<BannerAnswer | null>(props.banner);
  const [domains, setDomains] = useState('');
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState<'key' | 'domains' | 'check' | null>(null);
  const site = answer.items.find((item) => item.brand.id === brandId) ?? null;
  const errors = fieldErrors(problem);
  const domainError = errors.allowedDomains ?? Object.entries(errors).find(([field]) => field.startsWith('allowedDomains.'))?.[1];

  useEffect(() => {
    setDomains((site?.allowedDomains ?? []).join('\n'));
    setProblem(null);
    // Only when another brand is chosen (not on every refresh of "last seen").
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brandId]);

  const refresh = useCallback(async () => {
    const result = await api<SitesAnswer>('/v1/tracking/sites');
    if (result.ok) setAnswer(result.data);
  }, []);

  // "Last seen" stays live while the page is open (and visible).
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (!brandId || banner?.brand.id === brandId) return;
    let live = true;
    void api<BannerAnswer>(`/v1/tracking/banners/${brandId}`).then((result) => {
      if (live) setBanner(result.ok ? result.data : null);
    });
    return () => {
      live = false;
    };
  }, [brandId, banner?.brand.id]);

  async function run(kind: 'key' | 'domains' | 'check') {
    if (!site) return;
    setBusy(kind);
    setProblem(null);
    const path = `/v1/tracking/sites/${site.brand.id}${kind === 'check' ? '/check' : ''}`;
    const body =
      kind === 'domains'
        ? {
            allowedDomains: domains
              .split(/[\s,]+/)
              .map((item) => item.trim())
              .filter(Boolean),
          }
        : {};
    const result = await api<SitesAnswer>(path, { method: kind === 'domains' ? 'PUT' : 'POST', body });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setAnswer(result.data);
    const updated = result.data.items.find((item) => item.brand.id === site.brand.id);
    if (kind === 'domains') {
      setDomains((updated?.allowedDomains ?? []).join('\n'));
      toast.show({ tone: 'success', message: t('tracking.install.domainsSaved') });
    }
    if (kind === 'key') toast.show({ tone: 'success', message: t('tracking.install.keyMade') });
  }

  const rules = answer.rules;
  return (
    <div className="tracking-page">
      <header className="tracking-head">
        <h1>{t('tracking.settings.title')}</h1>
        <p className="muted">{t('tracking.settings.intro')}</p>
      </header>

      {answer.items.length === 0 ? (
        <EmptyState title={t('tracking.settings.noBrands')} text={t('tracking.settings.noBrandsText')} />
      ) : (
        <>
          <div className="tracking-toolbar">
            <SelectField label={t('tracking.brand')} value={brandId} options={answer.items.map((item) => ({ value: item.brand.id, label: item.brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
          </div>

          <Card title={t('tracking.rules.title')} titleAs="h2">
            <ul className="tracking-facts">
              <li>{rules.consentRequired ? t('tracking.rules.consentRequired') : t('tracking.rules.consentNotRequired')}</li>
              <li>{rules.anonymousCount ? t('tracking.rules.anonymousCount') : t('tracking.rules.noAnonymousCount')}</li>
              <li>{t('tracking.rules.retention', { days: rules.retentionDays })}</li>
              <li>{t('tracking.rules.proofs', { days: rules.consentProofDays })}</li>
              <li>{t('tracking.rules.identify')}</li>
              <li>{t('tracking.rules.dnt')}</li>
            </ul>
          </Card>

          {site && (
            <InstallCard
              site={site}
              origin={answer.origin}
              eventFields={rules.eventFields}
              domains={domains}
              onDomains={setDomains}
              domainError={domainError}
              busy={busy}
              onRun={(kind) => void run(kind)}
              onRefresh={() => void refresh()}
              timeZone={props.timeZone}
              grouping={props.grouping}
            />
          )}

          {banner && banner.brand.id === brandId && <BannerEditor key={banner.brand.id} initial={banner} timeZone={props.timeZone} onSaved={(saved) => {
            setBanner(saved);
            void refresh();
          }} />}
        </>
      )}
    </div>
  );
}

function InstallCard(props: {
  site: TrackedSite;
  origin: string;
  eventFields: string[];
  domains: string;
  onDomains: (value: string) => void;
  domainError?: string;
  busy: 'key' | 'domains' | 'check' | null;
  onRun: (kind: 'key' | 'domains' | 'check') => void;
  onRefresh: () => void;
  timeZone: string;
  grouping: Grouping;
}) {
  const { t } = useI18n();
  const { site } = props;
  const when = (value: string) => formatDateTime(t, value, props.timeZone);
  return (
    <Card title={t('tracking.install.title', { brand: site.brand.name })} titleAs="h2">
      <div className="tracking-stack">
        <div className="tracking-inline" aria-live="polite">
          <StatusChip tone={INSTALL_TONES[site.status]}>{t(`tracking.install.status.${codePart(site.status)}` as MessageKey)}</StatusChip>
          <span className="muted">
            {site.lastSeenAt ? t('tracking.install.lastSeen', { at: when(site.lastSeenAt), host: site.lastSeenHost ?? '—' }) : t('tracking.install.neverSeen')}
          </span>
          <span className="muted">{t('tracking.install.views30', { count: formatNumber(site.views30, props.grouping) })}</span>
          <Button size="sm" variant="tertiary" icon="refresh" onClick={props.onRefresh}>
            {t('tracking.install.refresh')}
          </Button>
        </div>

        {!site.siteKey ? (
          <>
            <p>{t('tracking.install.noKey')}</p>
            {site.canEdit && (
              <div className="tracking-inline">
                <Button variant="primary" loading={props.busy === 'key'} onClick={() => props.onRun('key')}>
                  {t('tracking.install.makeKey')}
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <p>{t('tracking.install.intro')}</p>
            <CopyField label={t('tracking.install.snippet')} value={site.snippet ?? ''} multiline />
            <p className="muted">{t('tracking.install.siteKey', { key: site.siteKey })}</p>
            <details className="tracking-details">
              <summary>{t('tracking.install.moreTitle')}</summary>
              <div className="tracking-stack">
                <p>{t('tracking.install.eventsIntro')}</p>
                <CopyField label={t('tracking.install.eventExample')} value={"whin.track('add_to_cart', { item_id: 'LAMP-7', value: 1499, currency: 'INR' })"} />
                <p className="muted">{t('tracking.install.eventFields', { fields: props.eventFields.join(', ') })}</p>
                <p>{t('tracking.install.consentIntro')}</p>
                <CopyField label={t('tracking.install.consentExample')} value={"whin('consent', { analytics: true, marketing: false })"} />
                <CopyField label={t('tracking.install.settingsLinkExample')} value={`<a href="#" data-whin-consent-settings>${t('tracking.install.settingsLinkWord')}</a>`} />
                <p className="muted">{t('tracking.install.formsNote')}</p>
              </div>
            </details>

            <div className="tracking-check">
              <div className="tracking-inline">
                {site.canEdit && (
                  <Button loading={props.busy === 'check'} onClick={() => props.onRun('check')}>
                    {t('tracking.install.check')}
                  </Button>
                )}
                {site.check && (
                  <span role="status">
                    <StatusChip tone={site.check.result === 'found' ? 'success' : 'warning'}>{t(`tracking.install.check.${codePart(site.check.result)}` as MessageKey)}</StatusChip>{' '}
                    <span className="muted">{t('tracking.install.checkedAt', { at: when(site.check.at), host: site.check.host ?? '—' })}</span>
                  </span>
                )}
              </div>
              <p className="muted">{t('tracking.install.checkNote')}</p>
            </div>
          </>
        )}

        <TextAreaField
          label={t('tracking.install.domains')}
          help={t('tracking.install.domainsHelp')}
          error={props.domainError}
          rows={3}
          dir="ltr"
          readOnly={!site.canEdit}
          value={props.domains}
          onChange={(event) => props.onDomains(event.target.value)}
        />
        {site.pageDomains.length > 0 && <p className="muted">{t('tracking.install.pageDomains', { domains: site.pageDomains.join(', ') })}</p>}
        {site.canEdit && (
          <div className="tracking-inline">
            <Button loading={props.busy === 'domains'} onClick={() => props.onRun('domains')}>
              {t('tracking.install.saveDomains')}
            </Button>
            <Link href="/website">{t('tracking.install.openWebsite')}</Link>
          </div>
        )}
      </div>
    </Card>
  );
}
