'use client';

import { Card, StatusChip } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import type { ProspectDetail } from '@/lib/prospects';

// M18-08: how a business found on Google Maps can end up in a campaign. Google gives no email
// addresses and none are taken from websites (WD-230): campaigns reach only people who agreed,
// through the call, the invite link they fill in themselves, or the consent recorded on the call.
const STEPS: { id: string; title: MessageKey; text: MessageKey }[] = [
  { id: 'call', title: 'prospects.path.callTitle', text: 'prospects.path.callText' },
  { id: 'agree', title: 'prospects.path.agreeTitle', text: 'prospects.path.agreeText' },
  { id: 'consent', title: 'prospects.path.consentTitle', text: 'prospects.path.consentText' },
  { id: 'campaign', title: 'prospects.path.campaignTitle', text: 'prospects.path.campaignText' },
];

export function CampaignPath(props: { detail: ProspectDetail }) {
  const { t } = useI18n();
  const { detail } = props;
  const stopped = detail.status === 'not_interested' || detail.status === 'do_not_contact' || detail.phoneCheck === 'wrong_number';
  const done: Record<string, boolean> = {
    call: detail.calls.length > 0,
    agree: detail.status === 'interested' || detail.status === 'converted',
    consent: detail.status === 'converted',
    campaign: detail.status === 'converted',
  };
  // A later step done means the earlier ones are behind them (an invite filled in without a call).
  for (let index = STEPS.length - 2; index >= 0; index--) if (done[STEPS[index + 1]!.id]) done[STEPS[index]!.id] = true;
  const next = stopped ? null : (STEPS.find((step) => !done[step.id])?.id ?? null);
  return (
    <Card title={t('prospects.path.title')}>
      <p className="muted prospect-path-note">{t('prospects.path.note')}</p>
      {stopped ? (
        <p className="prospect-path-stop">{t(detail.phoneCheck === 'wrong_number' ? 'prospects.path.stoppedWrong' : 'prospects.path.stopped')}</p>
      ) : (
        <ol className="prospect-path">
          {STEPS.map((step, index) => (
            <li key={step.id} className={step.id === next ? 'is-next' : done[step.id] ? 'is-done' : undefined}>
              <span className="prospect-path-number" aria-hidden="true">
                {index + 1}
              </span>
              <span className="prospect-path-body">
                <strong>{t(step.title)}</strong>
                <span className="muted">{t(step.text)}</span>
              </span>
              {done[step.id] ? (
                <StatusChip tone="success">{t('prospects.path.done')}</StatusChip>
              ) : step.id === next ? (
                <StatusChip tone="info">{t('prospects.path.next')}</StatusChip>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
