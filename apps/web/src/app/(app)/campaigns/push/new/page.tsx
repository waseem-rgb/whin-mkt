import '../../sends/sends.css';
import '../push.css';
import { PageHeader } from '@whinora/whin-ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { PushForm } from '@/components/push/push-sends';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import type { PushOptions } from '@/lib/push';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** A new push (M07-07): brand, list or segment, title, text, link and icon. */
export default async function NewPushRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'sends:send')) return <NoAccess session={session} />;
  const options = await serverGet<PushOptions>('/v1/push/send-options');
  if (!options) notFound();
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('push.form.title')}
        breadcrumbs={[
          { label: t('campaigns.title'), href: '/campaigns' },
          { label: t('push.list.title'), href: '/campaigns/push' },
          { label: t('push.form.title') },
        ]}
      />
      <div className="send-layout">
        <div className="send-stack">
          <PushForm options={options} push={null} />
        </div>
      </div>
    </>
  );
}
