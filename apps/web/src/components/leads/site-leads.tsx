'use client';

import { Button, buttonClass, Card, Modal, SelectField, StatusChip, TextField } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { codeKey, HEALTH_TONE } from '@/lib/ad-leads';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { SITE_BASES, SITE_METHODS, type SiteConnection, type SiteInfo } from '@/lib/site-leads';
import { type Shown, ShownOnce } from './ad-leads';

type Brand = { id: string; name: string };

/** A known code's words (sites first, then the ad lead words), else the code itself. */
export function useSiteCodeText() {
  const { t } = useI18n();
  return (code: string) => {
    for (const area of ['sites', 'adleads']) {
      const key = `${area}.code.${codeKey(code)}` as MessageKey;
      const text = t(key);
      if (text !== key) return text;
    }
    return code;
  };
}

/**
 * M08-07: Settings › Lead sites. The brands' connections to directory and property sites
 * (IndiaMART, JustDial, Sulekha, 99acres, MagicBricks, Housing.com, Bayut, Property Finder,
 * Dubizzle) with their health, and the list of sites (all still "to confirm with the owner").
 * Everyone with campaigns:view reads; Owners connect.
 */
export function SiteLeadsSettings(props: { connections: SiteConnection[]; sites: SiteInfo[]; brands: Brand[]; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const codeText = useSiteCodeText();
  const [items, setItems] = useState(props.connections);
  const [open, setOpen] = useState(false);
  const first = props.sites[0]?.code ?? 'indiamart';
  const [draft, setDraft] = useState({ brandId: props.brands[0]?.id ?? '', site: first, name: '', method: 'email', defaultBasis: 'service_reply_only' });
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const errors = fieldErrors(problem);
  const label = (code: string) => props.sites.find((site) => site.code === code)?.label ?? code;

  function start(site: string) {
    const brand = props.brands.find((item) => item.id === draft.brandId) ?? props.brands[0];
    setDraft({ ...draft, site, name: brand ? t('sites.defaultName', { brand: brand.name, site: label(site) }) : '' });
    setProblem(null);
    setOpen(true);
  }

  async function create() {
    setBusy(true);
    setProblem(null);
    const result = await api<SiteConnection & { secret: string }>('/v1/site-leads/connections', { method: 'POST', body: draft });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setOpen(false);
    setItems((current) => current.concat(result.data));
    setShown({
      title: t('sites.connected', { name: result.data.name }),
      values: [
        { label: t('sites.inboundAddress'), value: result.data.inboundAddress },
        { label: t('sites.webhookUrl'), value: result.data.url },
        { label: t('sites.secret'), value: result.data.secret },
      ],
    });
  }

  return (
    <div className="leads-settings">
      <header className="leads-settings-head">
        <h1>{t('sites.title')}</h1>
        <p className="muted">{t('sites.intro')}</p>
        {!props.canEdit && <p className="muted">{t('sites.readOnly')}</p>}
      </header>

      <Card title={t('sites.connections')}>
        {items.length === 0 ? (
          <p className="muted">{t('sites.none')}</p>
        ) : (
          <ul className="leads-sources">
            {items.map((item) => (
              <li key={item.id} className="leads-source">
                <div className="leads-source-head">
                  <strong>{item.name}</strong>
                  <StatusChip tone={HEALTH_TONE[item.health]}>{t(`adleads.health.${item.health}` as MessageKey)}</StatusChip>
                  <StatusChip tone="neutral">{t(`sites.method.${item.method}` as MessageKey)}</StatusChip>
                </div>
                <div className="muted">
                  {item.siteLabel} · {item.brand.name} · {t('adleads.received', { count: item.received })}
                  {item.lastLeadAt && ` · ${t('adleads.lastLead', { at: formatDateTime(t, item.lastLeadAt, props.timeZone) })}`}
                </div>
                {item.lastError && item.health === 'error' && (
                  <p className="field-error" role="status">
                    {codeText(item.lastError.code)}
                  </p>
                )}
                <div className="leads-source-actions">
                  <Link className={buttonClass('outline', 'sm')} href={`/settings/lead-sites/${item.id}`}>
                    {t('sites.open')}
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
        {props.canEdit && props.brands.length > 0 && (
          <Button icon="add" onClick={() => start(first)}>
            {t('sites.add')}
          </Button>
        )}
      </Card>

      <Card title={t('sites.catalogue')}>
        <p className="muted">{t('sites.catalogueHelp')}</p>
        <table className="leads-calls">
          <thead>
            <tr>
              <th scope="col">{t('sites.col.site')}</th>
              <th scope="col">{t('sites.col.country')}</th>
              <th scope="col">{t('sites.col.kind')}</th>
              <th scope="col">{t('sites.col.status')}</th>
              {props.canEdit && <th scope="col">{t('sites.col.action')}</th>}
            </tr>
          </thead>
          <tbody>
            {props.sites.map((site) => (
              <tr key={site.code}>
                <td>{site.label}</td>
                <td>{t(`sites.country.${site.country}` as MessageKey)}</td>
                <td>{t(`sites.kind.${codeKey(site.kind)}` as MessageKey)}</td>
                <td>
                  <StatusChip tone="warning">{t('sites.toConfirm')}</StatusChip>
                </td>
                {props.canEdit && (
                  <td>
                    <Button size="sm" disabled={props.brands.length === 0} onClick={() => start(site.code)}>
                      {t('sites.connect')}
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('sites.add')}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('sites.cancel')}</Button>
            <Button variant="primary" loading={busy} onClick={() => void create()}>
              {t('sites.connect')}
            </Button>
          </>
        }
      >
        <div className="leads-stack">
          <SelectField label={t('sites.brand')} required error={errors.brandId} value={draft.brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setDraft({ ...draft, brandId: event.target.value })} />
          <SelectField label={t('sites.site')} required error={errors.site} value={draft.site} options={props.sites.map((site) => ({ value: site.code, label: site.label }))} onChange={(event) => setDraft({ ...draft, site: event.target.value })} />
          <TextField label={t('sites.name')} required error={errors.name} maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          <SelectField label={t('sites.methodLabel')} help={t('sites.methodHelp')} error={errors.method} value={draft.method} options={SITE_METHODS.map((method) => ({ value: method, label: t(`sites.method.${method}` as MessageKey) }))} onChange={(event) => setDraft({ ...draft, method: event.target.value })} />
          <SelectField label={t('sites.basisLabel')} help={t('sites.basisHelp')} error={errors.defaultBasis} value={draft.defaultBasis} options={SITE_BASES.map((basis) => ({ value: basis, label: t(`sites.basis.${codeKey(basis)}` as MessageKey) }))} onChange={(event) => setDraft({ ...draft, defaultBasis: event.target.value })} />
          <p className="muted">{t('sites.mockNote')}</p>
        </div>
      </Modal>
      <ShownOnce shown={shown} onClose={() => setShown(null)} />
    </div>
  );
}
