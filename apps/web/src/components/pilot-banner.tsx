'use client';

import { SupportBanner } from '@whinora/whin-ui';
import { useI18n } from '@/i18n/i18n-provider';

/** Hosted test site (PILOT_MODE): on every page, so nobody mistakes it for the real thing. */
export function PilotBanner() {
  const { t } = useI18n();
  return (
    <div className="pilot-banner">
      <SupportBanner tone="warning" icon="warning" title={t('shell.pilot.title')} text={t('shell.pilot.text')} />
    </div>
  );
}
