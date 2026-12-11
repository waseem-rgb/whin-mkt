import '../sends/sends.css';
import '../push/push.css';
import { PageHeader } from '@whinora/whin-ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { type InAppMessage, InAppMessages, type InAppOptions } from '@/components/sending/inapp-messages';
import { NoAccess } from '@/components/no-access';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Campaigns › In-app messages (M20-06). */
export default async function InAppRoute() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'campaigns:view')) return <NoAccess session={session} />;
  const [answer, options] = await Promise.all([serverGet<{ items: InAppMessage[] }>('/v1/inapp/messages'), serverGet<InAppOptions>('/v1/inapp/messages/options')]);
  if (!answer || !options) notFound();
  return (
    <>
      <PageHeader linkAs={Link} title={t('sending.inapp.title')} breadcrumbs={[{ label: t('campaigns.title'), href: '/campaigns' }, { label: t('sending.inapp.title') }]} />
      <div className="send-stack">
        <InAppMessages items={answer.items} options={options} canEdit={can(session, 'content:edit')} timeZone={session.company?.timeZone ?? 'UTC'} />
      </div>
    </>
  );
}
