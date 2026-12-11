'use client';

import { Button, buttonClass, Card, CheckboxField, ConfirmDialog, EmptyState, Modal, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { API_SCOPE_KEYS, type ApiScope, CATEGORY_KEYS, LOCATION_KEYS, type MarketplaceItem, OBJECT_KEYS } from '@/lib/connectors';

const STATUS: Record<MarketplaceItem['status'], { key: MessageKey; tone: 'success' | 'info' | 'neutral' }> = {
  installed: { key: 'hub.market.status.installed', tone: 'success' },
  available: { key: 'hub.market.status.available', tone: 'info' },
  coming_soon: { key: 'hub.market.status.comingSoon', tone: 'neutral' },
};
/** Partner apps' own words (each written out, so every key exists). */
const APP_TEXT: Record<string, MessageKey> = {
  loyalty_lens: 'hub.market.app.loyaltyLens',
  review_relay: 'hub.market.app.reviewRelay',
  sheet_bridge: 'hub.market.app.sheetBridge',
};
const APP_CATEGORY_KEYS: Record<string, MessageKey> = { ...CATEGORY_KEYS, productivity: 'hub.market.category.productivity' };

/** M22-10 Settings → Marketplace: every connector and partner app, by category, with search. */
export function Marketplace(props: { initial: MarketplaceItem[]; manage: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState(props.initial);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [installing, setInstalling] = useState<MarketplaceItem | null>(null);
  const [removing, setRemoving] = useState<MarketplaceItem | null>(null);
  const [shown, setShown] = useState<{ key: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const categories = useMemo(() => [...new Set(items.map((item) => item.category))], [items]);
  const visible = items.filter((item) => (!category || item.category === category) && (!query.trim() || `${item.name} ${item.publisher}`.toLowerCase().includes(query.trim().toLowerCase())));
  const grouped = categories.map((one) => ({ category: one, items: visible.filter((item) => item.category === one) })).filter((group) => group.items.length);

  const replace = (item: MarketplaceItem) => setItems((list) => list.map((one) => (one.kind === item.kind && one.id === item.id ? item : one)));
  const label = (value: string) => (OBJECT_KEYS[value] ? t(OBJECT_KEYS[value]!) : API_SCOPE_KEYS[value as ApiScope] ? t(API_SCOPE_KEYS[value as ApiScope]) : value);

  async function uninstall(item: MarketplaceItem) {
    setBusy(true);
    const result = await api<{ item: MarketplaceItem }>(`/v1/marketplace/apps/${item.id}`, { method: 'DELETE' });
    setBusy(false);
    setRemoving(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    replace(result.data.item);
    toast.show({ tone: 'success', message: t('hub.market.uninstalled', { name: item.name }) });
  }

  return (
    <>
      <Card title={t('hub.market.title')} icon="app">
        <p className="hub-note">{t('hub.market.intro')}</p>
        <div className="hub-market-filters">
          <TextField label={t('hub.market.search')} value={query} maxLength={80} onChange={(event) => setQuery(event.target.value)} />
          <SelectField
            label={t('hub.market.category')}
            value={category}
            options={[{ value: '', label: t('hub.market.allCategories') }, ...categories.map((one) => ({ value: one, label: APP_CATEGORY_KEYS[one] ? t(APP_CATEGORY_KEYS[one]!) : one }))]}
            onChange={(event) => setCategory(event.target.value)}
          />
        </div>
      </Card>
      {grouped.length === 0 && <EmptyState icon="no-results" title={t('hub.market.nothing')} />}
      {grouped.map((group) => (
        <Card key={group.category} title={APP_CATEGORY_KEYS[group.category] ? t(APP_CATEGORY_KEYS[group.category]!) : group.category}>
          <ul className="hub-market-grid">
            {group.items.map((item) => (
              <li key={`${item.kind}:${item.id}`} className="hub-market-item">
                <div className="hub-market-head">
                  <strong>{item.name}</strong>
                  <StatusChip tone={STATUS[item.status].tone}>{t(STATUS[item.status].key)}</StatusChip>
                </div>
                <p className="hub-note">
                  {item.kind === 'app' ? t('hub.market.byPartner', { publisher: item.publisher }) : t('hub.market.byWhin')} · {t(LOCATION_KEYS[item.location] ?? 'hub.location.unknown')}
                </p>
                {item.kind === 'app' && APP_TEXT[item.id] && <p>{t(APP_TEXT[item.id]!)}</p>}
                <p className="hub-note">
                  {t('hub.market.reads')}: {item.reads.length ? item.reads.map(label).join(', ') : t('hub.market.none')}
                </p>
                <p className="hub-note">
                  {t('hub.market.writes')}: {item.writes.length ? item.writes.map(label).join(', ') : t('hub.market.none')}
                </p>
                <span className="hub-actions">
                  {item.kind === 'connector' && item.status !== 'coming_soon' && (
                    <Link className={buttonClass(item.status === 'installed' ? 'outline' : 'primary', 'sm')} href={`/settings/connectors/${item.id}`}>
                      {item.status === 'installed' ? t('hub.market.open') : t('hub.market.connect')}
                    </Link>
                  )}
                  {item.kind === 'app' && item.status === 'available' && props.manage && (
                    <Button size="sm" variant="primary" icon="add" onClick={() => setInstalling(item)}>
                      {t('hub.market.install')}
                    </Button>
                  )}
                  {item.kind === 'app' && item.status === 'installed' && props.manage && (
                    <Button size="sm" variant="tertiary" icon="delete" onClick={() => setRemoving(item)}>
                      {t('hub.market.uninstall')}
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {installing && (
        <InstallModal
          item={installing}
          onClose={() => setInstalling(null)}
          onInstalled={(key, item) => {
            setInstalling(null);
            replace(item);
            setShown({ key, name: item.name });
          }}
        />
      )}
      {shown && (
        <Modal open title={t('hub.market.keyTitle', { name: shown.name })} description={t('hub.market.keyText')} onClose={() => setShown(null)} footer={<Button variant="primary" onClick={() => setShown(null)}>{t('hub.api.done')}</Button>}>
          <p>
            <code dir="ltr">{shown.key}</code>
          </p>
          <Button icon="copy" onClick={() => void navigator.clipboard?.writeText(shown.key).then(() => toast.show({ tone: 'success', message: t('hub.api.copied') }), () => toast.show({ tone: 'error', message: t('hub.api.copyFailed') }))}>
            {t('hub.api.copy')}
          </Button>
        </Modal>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={t('hub.market.uninstallTitle', { name: removing?.name ?? '' })}
        description={t('hub.market.uninstallText')}
        confirmLabel={t('hub.market.uninstall')}
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && void uninstall(removing)}
      />
    </>
  );
}

/** Consent: the app's scopes, each ticked by the installer, before its key is made. */
function InstallModal(props: { item: MarketplaceItem; onClose: () => void; onInstalled: (key: string, item: MarketplaceItem) => void }) {
  const { t } = useI18n();
  const [agreed, setAgreed] = useState<ApiScope[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const all = props.item.scopes.every((scope) => agreed.includes(scope));

  async function install() {
    setBusy(true);
    const result = await api<{ key: string; item: MarketplaceItem }>(`/v1/marketplace/apps/${props.item.id}/install`, { method: 'POST', body: { consent: agreed } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem.message);
      return;
    }
    props.onInstalled(result.data.key, result.data.item);
  }

  return (
    <Modal
      open
      title={t('hub.market.installTitle', { name: props.item.name })}
      description={t('hub.market.consentText', { name: props.item.name })}
      onClose={props.onClose}
      footer={
        <>
          <Button variant="tertiary" onClick={props.onClose}>
            {t('settings.cancel')}
          </Button>
          <Button variant="primary" disabled={!all} loading={busy} onClick={() => void install()}>
            {t('hub.market.install')}
          </Button>
        </>
      }
    >
      {problem && (
        <p className="hub-note" role="alert">
          {problem}
        </p>
      )}
      <fieldset className="hub-form">
        <legend>{t('hub.market.scopes')}</legend>
        {props.item.scopes.map((scope) => (
          <CheckboxField key={scope} label={t(API_SCOPE_KEYS[scope])} checked={agreed.includes(scope)} onChange={(event) => setAgreed((now) => (event.target.checked ? [...now, scope] : now.filter((one) => one !== scope)))} />
        ))}
      </fieldset>
      <p className="hub-note">{t('hub.market.consentNote')}</p>
    </Modal>
  );
}
