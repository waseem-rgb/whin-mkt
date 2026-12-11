'use client';

import { buttonClass, Card, SearchField, StatusChip } from '@whinora/whin-ui';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { CATEGORY_KEYS, CATEGORY_ORDER, type Connector, OBJECT_KEYS, STATUS_KEYS, STATUS_TONES } from '@/lib/connectors';

/**
 * M22-01 Settings › Connectors: every connector of the catalogue by category, with its status, how
 * it signs in and what it brings in or sends out. Coming-soon connectors are listed but not opened.
 */
export function ConnectorsList(props: { items: Connector[]; canManage: boolean }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return props.items.filter((item) => !words || item.name.toLowerCase().includes(words) || t(CATEGORY_KEYS[item.category]!).toLowerCase().includes(words));
  }, [props.items, query, t]);
  const connected = props.items.filter((item) => item.status === 'connected').length;

  return (
    <div className="settings-stack">
      <p className="muted settings-note">{t('hub.intro')}</p>
      <p className="muted settings-note">{t('hub.mockNote')}</p>
      <p className="muted settings-note">{t('hub.connectedCount', { count: connected })}</p>
      <SearchField label={t('hub.search')} value={query} onChange={(event) => setQuery(event.target.value)} />
      {CATEGORY_ORDER.map((category) => {
        const items = shown.filter((item) => item.category === category);
        if (!items.length) return null;
        return (
          <Card key={category} title={t(CATEGORY_KEYS[category]!)} icon="branch">
            <ul className="hub-grid">
              {items.map((item) => (
                <li key={item.provider} className="hub-tile">
                  <div className="hub-tile-head">
                    <strong>{item.name}</strong>
                    {item.ready ? <StatusChip tone={STATUS_TONES[item.status]}>{t(STATUS_KEYS[item.status])}</StatusChip> : <StatusChip tone="neutral">{t('hub.comingSoon')}</StatusChip>}
                  </div>
                  <p className="muted hub-tile-text">{t(item.auth === 'oauth' ? 'hub.auth.oauth' : 'hub.auth.keys')}</p>
                  {item.objects.length > 0 && (
                    <p className="muted hub-tile-text">
                      {item.objects.filter((object) => object.direction === 'in').length > 0 &&
                        t('hub.bringsIn', { list: item.objects.filter((object) => object.direction === 'in').map((object) => (OBJECT_KEYS[object.key] ? t(OBJECT_KEYS[object.key]!) : object.key)).join(', ') })}{' '}
                      {item.objects.filter((object) => object.direction === 'out').length > 0 &&
                        t('hub.sendsOut', { list: item.objects.filter((object) => object.direction === 'out').map((object) => (OBJECT_KEYS[object.key] ? t(OBJECT_KEYS[object.key]!) : object.key)).join(', ') })}
                    </p>
                  )}
                  {item.accountLabel && <p className="hub-tile-text">{item.accountLabel}</p>}
                  {item.ready && (
                    <Link className={buttonClass(item.status === 'not_connected' && props.canManage ? 'primary' : 'outline', 'sm')} href={`/settings/connectors/${item.provider}`}>
                      {item.status === 'not_connected' && props.canManage ? t('hub.connect') : t('hub.open')}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        );
      })}
      {shown.length === 0 && <p className="muted">{t('hub.noResults')}</p>}
    </div>
  );
}
