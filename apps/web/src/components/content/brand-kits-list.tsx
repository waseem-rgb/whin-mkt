'use client';

import { Card, Chip, EmptyState, PageHeader, StatusChip } from '@whinora/whin-ui';
import Link from 'next/link';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type BrandKitSummary, COLOUR_KEYS } from '@/lib/content';
import { ContentNav } from './content-nav';

/** M05-01: every brand this person may see, with its kit's colours, version and contrast state. */
export function BrandKitsList(props: { items: BrandKitSummary[]; timeZone: string }) {
  const { t } = useI18n();
  return (
    <>
      <PageHeader linkAs={Link} title={t('content.kits.title')} subtitle={t('content.kits.subtitle')} count={props.items.length} />
      <ContentNav />
      {props.items.length === 0 ? (
        <Card>
          <EmptyState icon="empty" title={t('content.kits.none')} />
        </Card>
      ) : (
        <ul className="content-kits">
          {props.items.map((item) => (
            <li key={item.brandId}>
              <Card className="content-kit-card">
                <div className="content-kit-head">
                  <Link href={`/content/brand-kit/${item.brandId}`} className="content-kit-name">
                    <bdi>{item.brandName}</bdi>
                  </Link>
                  {item.brandStatus !== 'active' && <StatusChip tone="neutral">{t('content.kits.brandArchived')}</StatusChip>}
                </div>
                <ul className="content-kit-colours" aria-label={t('content.kit.colours')}>
                  {COLOUR_KEYS.map((key) => (
                    <li key={key} title={`${t(`content.colour.${key}` as MessageKey)} ${item.colours[key]}`}>
                      <span className="content-swatch" style={{ background: item.colours[key] }} aria-hidden="true" />
                      <span className="sr-only">{`${t(`content.colour.${key}` as MessageKey)} ${item.colours[key]}`}</span>
                    </li>
                  ))}
                </ul>
                <p className="content-muted">
                  {item.version === 0
                    ? t('content.kits.notSet')
                    : t('content.kits.version', { n: item.version, date: item.savedAt ? formatDate(t, item.savedAt, props.timeZone) : '', name: item.savedBy ?? '' })}
                </p>
                <div className="content-chips">
                  {item.version > 0 &&
                    (item.contrastFailing > 0 ? (
                      <StatusChip tone="warning">{t('content.kits.contrastKept', { n: item.contrastFailing })}</StatusChip>
                    ) : (
                      <StatusChip tone="success">{t('content.kits.contrastOk')}</StatusChip>
                    ))}
                  {item.footerLanguages.map((lang) => (
                    <Chip key={lang}>{t('content.kits.footerIn', { language: t(`content.lang.${lang}` as MessageKey) })}</Chip>
                  ))}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
