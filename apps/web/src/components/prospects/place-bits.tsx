'use client';

import { StatusChip } from '@whinora/whin-ui';
import { useI18n } from '@/i18n/i18n-provider';
import { PHONE_CHECK_LABEL, PHONE_CHECK_TONE, type PhoneCheck, type Place } from '@/lib/prospects';

/** The business name with its Google Maps link (Google's terms: results link back to Maps). */
export function PlaceName(props: { place: Place }) {
  const { t } = useI18n();
  return (
    <span className="prospect-name">
      <bdi>{props.place.name}</bdi>
      {props.place.mapsUrl && (
        <a href={props.place.mapsUrl} target="_blank" rel="noopener noreferrer" className="muted">
          {t('prospects.openMaps')}
        </a>
      )}
    </span>
  );
}

/** A website link, only for http(s) addresses: shown as its domain (the full address on hover). */
export function PlaceWebsite(props: { url: string | null }) {
  if (!props.url || !/^https?:\/\//i.test(props.url)) return null;
  const domain = props.url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#]/)[0];
  return (
    <a href={props.url} target="_blank" rel="noopener noreferrer nofollow" dir="ltr" title={props.url} className="place-website">
      {domain}
    </a>
  );
}

/** "★ 4.7 · 931 reviews" in one line. */
export function PlaceRating(props: { place: Place }) {
  const { t } = useI18n();
  if (props.place.rating === null) return null;
  return (
    <span className="place-rating" title={t('prospects.ratingValue', { rating: props.place.rating.toFixed(1), count: props.place.ratings ?? 0 })}>
      {t('prospects.ratingShort', { rating: props.place.rating.toFixed(1), count: props.place.ratings ?? 0 })}
    </span>
  );
}

/** Type and short area under the business name; the full address on hover. Closed businesses say so. */
export function PlaceArea(props: { place: Place }) {
  const { t } = useI18n();
  const line = [props.place.category, props.place.area].filter(Boolean).join(' · ');
  return (
    <span className="place-area">
      {line && (
        <span className="muted" title={props.place.address ?? undefined}>
          <bdi>{line}</bdi>
        </span>
      )}
      {props.place.closed && <StatusChip tone="error">{t(props.place.closed === 'permanently' ? 'prospects.closed.permanently' : 'prospects.closed.temporarily')}</StatusChip>}
    </span>
  );
}

/** The phone as a call link with what we know about it. */
export function PlacePhone(props: { phone: string | null; check: PhoneCheck; callable?: boolean }) {
  const { t } = useI18n();
  return (
    <span className="place-phone">
      {props.phone &&
        (props.callable === false ? (
          <span dir="ltr" className="prospect-phone">{props.phone}</span>
        ) : (
          <a href={'tel:' + props.phone.replace(/\s+/g, '')} dir="ltr" className="prospect-phone">
            {props.phone}
          </a>
        ))}
      <StatusChip tone={PHONE_CHECK_TONE[props.check]}>{t(PHONE_CHECK_LABEL[props.check])}</StatusChip>
    </span>
  );
}

/** Google's attribution under results. */
export function PoweredByGoogle() {
  const { t } = useI18n();
  return <p className="prospects-attribution muted">{t('prospects.finder.poweredBy')}</p>;
}
