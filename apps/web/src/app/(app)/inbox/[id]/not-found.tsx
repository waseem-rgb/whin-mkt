'use client';

import { NotFoundState } from '@/components/page-states';
import { useI18n } from '@/i18n/i18n-provider';

/** M00-08 / R3 #1: a request that does not exist, or that this person may not see. */
export default function InboxRequestNotFound() {
  const { t } = useI18n();
  return <NotFoundState icon="inbox" title={t('inbox.notFound')} backHref="/inbox" backLabel={t('inbox.backToInbox')} />;
}
