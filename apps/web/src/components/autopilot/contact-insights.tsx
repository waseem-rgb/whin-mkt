'use client';

import { Card, FactList, StatusChip } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { bandTone, type ContactScores, type ContactSendTimes, hourText } from '@/lib/autopilot';
import { useScoreReason } from './agents-home';

/**
 * M17-02, M17-03 on the contact: the predicted scores with their top reasons (only with profiling
 * consent: otherwise it says so), and the best send time per channel.
 */
export function ContactInsightsCard(props: { scores: ContactScores | null; sendTimes: ContactSendTimes | null }) {
  const { t } = useI18n();
  const reasonText = useScoreReason();
  if (!props.scores && !props.sendTimes) return null;
  return (
    <Card title={t('autopilot.contact.title')} titleAs="h2" icon="ai">
      {props.scores && !props.scores.profilingConsent && <p className="muted">{t('autopilot.contact.noConsent')}</p>}
      {props.scores?.profilingConsent && props.scores.items.length === 0 && <p className="muted">{t('autopilot.contact.noScore')}</p>}
      {props.scores?.items.map((item) => (
        <div key={item.kind} className="autopilot-score">
          <p className="autopilot-inline">
            <strong>{t(`autopilot.scores.kind.${item.kind}` as MessageKey)}</strong>
            <StatusChip tone={bandTone(item.kind, item.band)}>{t('autopilot.scores.scoreBand', { score: item.score, band: t(`autopilot.band.${item.band}` as MessageKey) })}</StatusChip>
            <span className="muted">{t(`autopilot.scores.method.${item.model.method}` as MessageKey)}</span>
          </p>
          <ul className="autopilot-list">
            {item.reasons.map((reason) => (
              <li key={reason.feature}>{reasonText(reason)}</li>
            ))}
          </ul>
        </div>
      ))}
      {props.sendTimes && (
        <FactList
          facts={props.sendTimes.items.map((item) => ({
            id: item.channel,
            label: t('autopilot.contact.bestTime', { channel: t(`autopilot.channel.${item.channel}` as MessageKey) }),
            value: item.localHour === null ? t('autopilot.contact.audienceTime') : t('autopilot.contact.ownTime', { time: hourText(item.localHour), count: item.samples }),
          }))}
        />
      )}
    </Card>
  );
}
