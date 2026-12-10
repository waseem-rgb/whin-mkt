'use client';

import { useI18n } from '@/i18n/i18n-provider';
import type { Place } from '@/lib/prospects';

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

/** A website link, only for http(s) addresses. */
export function PlaceWebsite(props: { url: string | null }) {
  if (!props.url || !/^https?:\/\//i.test(props.url)) return null;
  return (
    <a href={props.url} target="_blank" rel="noopener noreferrer nofollow" dir="ltr">
      {props.url.replace(/^https?:\/\//i, '').replace(/\/$/, '')}
    </a>
  );
}

export function PlaceRating(props: { place: Place }) {
  const { t } = useI18n();
  if (props.place.rating === null) return null;
  return <span dir="ltr">{t('prospects.ratingValue', { rating: props.place.rating.toFixed(1), count: props.place.ratings ?? 0 })}</span>;
}

/** Google's attribution under results. */
export function PoweredByGoogle() {
  const { t } = useI18n();
  return <p className="prospects-attribution muted">{t('prospects.finder.poweredBy')}</p>;
}
