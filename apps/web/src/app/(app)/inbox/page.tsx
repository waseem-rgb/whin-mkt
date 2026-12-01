import { EmptyState, PageHeader } from '@whinora/whin-ui';
import { getI18n } from '@/i18n/server';

// The Inbox page. Approvals (approve, send back, reject) arrive with M00-08; until then it is empty.
export default async function InboxPage() {
  const { t } = await getI18n();
  return (
    <>
      <PageHeader title={t('inbox.title')} />
      <EmptyState icon="inbox" title={t('inbox.emptyTitle')} text={t('inbox.emptyText')} />
    </>
  );
}
