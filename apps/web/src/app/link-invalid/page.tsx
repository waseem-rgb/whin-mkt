import '../privacy/notice.css';
import '../preferences/preferences.css';
import { Card, EmptyState } from '@whinora/whin-ui';
import { MktLogo } from '@whinora/whin-ui/mkt';
import type { Metadata } from 'next';
import { MESSAGES } from '@/i18n/catalogue';
import { translator } from '@/i18n/translate';

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** /link-invalid (M06-05): where a changed or unknown email link lands (no sign-in). */
export default function LinkInvalidPage() {
  const t = translator(MESSAGES.en);
  return (
    <main className="notice-page" lang="en" dir="ltr">
      <div className="notice-sheet">
        <MktLogo brand />
        <Card className="preference-card">
          <EmptyState icon="warning" title={t('emailReports.link.invalidTitle')} text={t('emailReports.link.invalidText')} />
        </Card>
      </div>
    </main>
  );
}
