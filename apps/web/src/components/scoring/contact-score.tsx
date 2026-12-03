'use client';

import { Card, StatusChip } from '@whinora/whin-ui';
import Link from 'next/link';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ContactScore, type ScoreHistoryItem, signed } from '@/lib/scoring';

/**
 * The lead score on a contact (M08-04): the score in each model that covers them, MQL or not, what
 * it is made of, and the history — each change with its reason (rule), before and after.
 */
export function ContactScoreCard(props: { items: ContactScore[]; history: ScoreHistoryItem[]; timeZone: string }) {
  const { t } = useI18n();
  const tk = (key: string, values?: Record<string, string | number>) => t(key.replace(/_/g, "-") as MessageKey, values);
  if (!props.items.length) {
    return (
      <Card title={t('scoring.contact.title')} titleAs="h2" className="contact-score">
        <p className="muted">
          {t('scoring.contact.noModel')} <Link href="/settings/lead-scoring">{t('scoring.contact.setUp')}</Link>
        </p>
      </Card>
    );
  }
  return (
    <Card title={t('scoring.contact.title')} titleAs="h2" className="contact-score">
      <div className="contact-score-models">
        {props.items.map((item) => (
          <section key={item.model.id} className="contact-score-model" aria-label={item.model.name}>
            <p className="contact-score-number">
              <strong>{item.score}</strong>
              <span className="muted">{t('scoring.contact.of', { threshold: item.model.mqlThreshold })}</span>
              {item.mql ? <StatusChip tone="success">{t('scoring.contact.mql')}</StatusChip> : <StatusChip tone="neutral">{t('scoring.contact.notMql')}</StatusChip>}
            </p>
            <p className="muted">
              {item.model.brand ? t('scoring.brandModel', { brand: item.model.brand.name }) : t('scoring.companyModel')}
              {item.mqlAt && ` · ${t('scoring.contact.mqlSince', { date: formatDateTime(t, item.mqlAt, props.timeZone) })}`}
            </p>
            {item.parts.length > 0 && (
              <ul className="contact-score-parts">
                {item.parts.map((part) => (
                  <li key={part.ruleId}>
                    <bdi>{part.label}</bdi> <span className="num">{signed(part.points)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
      <h3 className="contact-score-history-title">{t('scoring.contact.history')}</h3>
      {props.history.length === 0 ? (
        <p className="muted">{t('scoring.contact.noHistory')}</p>
      ) : (
        <ol className="contact-score-history">
          {props.history.map((entry) => (
            <li key={entry.id}>
              <span className="contact-score-when">{formatDateTime(t, entry.occurredAt, props.timeZone)}</span>
              <span>
                <strong className="num">
                  {entry.before} → {entry.after}
                </strong>{' '}
                {tk(`scoring.trigger.${entry.trigger.replace('_', '-')}`)}
                {props.items.length > 1 && ` · ${entry.model.name}`}
                {entry.becameMql && (
                  <>
                    {' '}
                    <StatusChip tone="success">{t('scoring.contact.becameMql')}</StatusChip>
                  </>
                )}
              </span>
              {entry.changes.length > 0 && (
                <span className="muted">
                  {entry.changes.map((change) => t('scoring.contact.change', { rule: change.label, before: signed(change.before), after: signed(change.after) })).join(' · ')}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
