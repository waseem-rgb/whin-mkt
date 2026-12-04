import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { AssistantTokens, type AssistantTokensAnswer } from '@/components/settings/assistant-tokens';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession, SERVER_API_URL, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Assistants (M17-04): assistants:use makes and revokes own tokens; Owners see everyone's. */
export default async function AssistantsSettingsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'assistants:use')) return <NoAccess session={session} titleAs="h2" />;
  const answer = await serverGet<AssistantTokensAnswer>('/v1/assistant-tokens');
  if (!answer) return <ErrorState title={t('settings.error.loadFailed')} />;
  // The address an assistant on this machine calls (the API itself, not the web app's proxy).
  const mcpUrl = `${(process.env.API_PUBLIC_URL ?? SERVER_API_URL).replace(/\/$/, '')}/v1/mcp`;
  return <AssistantTokens initial={answer} timeZone={session.company?.timeZone ?? 'UTC'} mcpUrl={mcpUrl} />;
}
