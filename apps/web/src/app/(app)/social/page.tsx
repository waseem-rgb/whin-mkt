import '../campaigns/sends/sends.css';
import '../messaging/messaging.css';
import '@/components/social/social.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { SocialHome, type SocialTab } from '@/components/social/social-home';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { AccountsAnswer, PostsAnswer } from '@/lib/social';
import type { InboxList, ListeningOverview, MentionsAnswer } from '@/lib/social-inbox';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Social (M12): posts, inbox, listening and accounts. channels:view opens it; Agency users see only their brands. */
export default async function SocialRoute(props: { searchParams: Promise<{ tab?: string; connected?: string }> }) {
  const [{ t }, result, query] = await Promise.all([getI18n(), loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') return <ErrorState title={t('social.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'channels:view')) return <NoAccess session={session} />;
  const [accounts, posts, inbox, listening, mentions] = await Promise.all([
    serverGet<AccountsAnswer>('/v1/social/accounts'),
    serverGet<PostsAnswer>('/v1/social/posts'),
    serverGet<InboxList>('/v1/social/inbox'),
    serverGet<ListeningOverview>('/v1/social/listening'),
    serverGet<MentionsAnswer>('/v1/social/listening/mentions'),
  ]);
  if (!accounts || !posts) return <ErrorState title={t('social.loadFailed')} />;
  const connected = query.connected && UUID.test(query.connected) ? query.connected : null;
  const tab: SocialTab = query.tab === 'accounts' || connected ? 'accounts' : query.tab === 'inbox' && inbox ? 'inbox' : query.tab === 'listening' && listening ? 'listening' : 'posts';
  return <SocialHome key={tab} tab={tab} accounts={accounts} posts={posts} inbox={inbox} listening={listening} mentions={mentions} connected={connected} timeZone={session.company?.timeZone ?? 'UTC'} grouping={session.company?.numberFormat ?? 'international'} />;
}
