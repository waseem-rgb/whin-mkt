import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import type { Brand } from '@/components/settings/brands-settings';
import { type Invitation, type Member, UsersSettings } from '@/components/settings/users-settings';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/**
 * Settings → Users (M00-04): members, and for those who may invite, the invitations. M00-05: an
 * Owner changes roles and Agency brands, and removes members. The API checks every step too.
 */
export default async function UsersSettingsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'users:view')) return <NoAccess session={session} titleAs="h2" />;
  const canInvite = can(session, 'users:invite');
  const canManage = can(session, 'users:manage');
  const [members, invitations, brands] = await Promise.all([
    serverGet<{ items: Member[] }>('/v1/members'),
    canInvite ? serverGet<{ items: Invitation[] }>('/v1/invitations') : Promise.resolve(null),
    serverGet<{ items: Brand[] }>('/v1/brands'),
  ]);
  if (!members || !brands) return <ErrorState title={t('settings.error.loadFailed')} />;
  return (
    <UsersSettings
      members={members.items}
      invitations={invitations?.items ?? null}
      access={{ canInvite, canManage, canInviteOwner: session.role === 'owner' }}
      brands={brands.items.filter((brand) => brand.status === 'active').map(({ id, name }) => ({ id, name }))}
      companyName={session.company?.displayName ?? ''}
      currentUserId={session.user.id}
      timeZone={session.company?.timeZone ?? 'UTC'}
    />
  );
}
