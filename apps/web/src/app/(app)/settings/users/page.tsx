import { ErrorState } from '@whinora/whin-ui';
import { type Invitation, type Member, UsersSettings } from '@/components/settings/users-settings';
import { getI18n } from '@/i18n/server';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Users (M00-04): members, and for owners the invitations. */
export default async function UsersSettingsPage() {
  const [{ t }, session] = await Promise.all([getI18n(), loadSession()]);
  if (session.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  // M00-05: replace with permission users:invite
  const isOwner = session.session.role === 'owner';
  const [members, invitations] = await Promise.all([
    serverGet<{ items: Member[] }>('/v1/members'),
    isOwner ? serverGet<{ items: Invitation[] }>('/v1/invitations') : Promise.resolve(null),
  ]);
  if (!members) return <ErrorState title={t('settings.error.loadFailed')} />;
  return (
    <UsersSettings
      members={members.items}
      invitations={invitations?.items ?? null}
      canEdit={isOwner}
      currentUserId={session.session.user.id}
    />
  );
}
