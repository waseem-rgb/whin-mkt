import '@/components/social/social.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { PostComposer } from '@/components/social/post-composer';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { ComposerOptions } from '@/lib/social';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** M12-02: a new social post (sends:send), optionally for a campaign (?campaign=<id>). */
export default async function NewPostRoute(props: { searchParams: Promise<{ brand?: string; campaign?: string }> }) {
  const [result, query] = await Promise.all([loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') notFound();
  if (!can(result.session, 'sends:send')) return <NoAccess session={result.session} />;
  const brand = query.brand && UUID.test(query.brand) ? `?brandId=${query.brand}` : '';
  const options = await serverGet<ComposerOptions>(`/v1/social/options${brand}`);
  if (!options) notFound();
  return <PostComposer post={null} options={options} timeZone={result.session.company?.timeZone ?? 'UTC'} campaignId={query.campaign && UUID.test(query.campaign) ? query.campaign : null} />;
}
