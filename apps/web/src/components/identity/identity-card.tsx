'use client';

import { Card, StatusChip } from '@whinora/whin-ui';
import Link from 'next/link';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { IDENTIFIER_KEYS, type IdentityCard } from '@/lib/identity';

/**
 * The profile's Identity card (M21-03): every identifier with where and when it was first seen, the
 * profiles merged into this one and its possible matches. Another brand's profile (Agency) shows
 * masked email and phone.
 */
export function ContactIdentityCard(props: { card: IdentityCard; timeZone: string }) {
  const { t } = useI18n();
  const { identifiers, linked } = props.card;
  const when = (value: string | null) => (value ? formatDateTime(t, value, props.timeZone) : '—');
  return (
    <Card title={t('identity.card.title')} titleAs="h2" className="identity-card">
      <h3 className="identity-why">{t('identity.card.identifiers')}</h3>
      {identifiers.length === 0 ? (
        <p className="muted">{t('identity.card.none')}</p>
      ) : (
        <ul className="identity-identifiers">
          {identifiers.map((item, index) => (
            <li key={`${item.kind}-${item.value}-${index}`}>
              <span className="identity-kind">{t(IDENTIFIER_KEYS[item.kind])}</span>
              <bdi dir="ltr" className="identity-value">
                {item.value}
              </bdi>
              <span className="muted small">
                {item.where && `${t('identity.card.where')}: ${item.where} · `}
                {t('identity.card.firstSeen')}: {when(item.firstSeenAt)}
                {item.lastSeenAt && ` · ${t('identity.card.lastSeen')}: ${when(item.lastSeenAt)}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3 className="identity-why">{t('identity.card.linked')}</h3>
      {linked.length === 0 ? (
        <p className="muted">{t('identity.card.noLinked')}</p>
      ) : (
        <ul className="identity-identifiers">
          {linked.map((item) => (
            <li key={`${item.relation}-${item.id}`}>
              {item.masked ? (
                <bdi>{item.displayName}</bdi>
              ) : (
                <Link href={`/audience/${item.id}`}>
                  <bdi>{item.displayName}</bdi>
                </Link>
              )}
              <span className="muted small" dir="ltr">
                {[item.email, item.phone].filter(Boolean).join(' · ')}
              </span>
              <StatusChip tone={item.relation === 'possible_match' ? 'warning' : 'neutral'}>
                {item.relation === 'possible_match' ? t('identity.card.possibleMatch', { score: item.score ?? 0 }) : t('identity.card.mergedIntoThis')}
              </StatusChip>
              {item.masked && <span className="muted small">{t('identity.card.masked')}</span>}
            </li>
          ))}
        </ul>
      )}
      {linked.some((item) => item.relation === 'possible_match') && (
        <p>
          <Link href="/audience/matches">{t('identity.card.review')}</Link>
        </p>
      )}
    </Card>
  );
}
