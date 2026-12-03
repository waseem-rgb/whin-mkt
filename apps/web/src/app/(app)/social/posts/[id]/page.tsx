import '@/components/social/social.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { PostComposer } from '@/components/social/post-composer';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { ComposerOptions, SocialPost } from '@/lib/social';

export const dynamic = 'force-dynamic';

/** M12-02: one social post — editable while a draft (or scheduled), otherwise its result per network. */
export default async function PostRoute(props: { params: Promise<{ id: string }> }) {
  const [{ id }, result] = await Promise.all([props.params, loadSession()]);
  if (result.status !== 'signed-in') notFound();
  if (!can(result.session, 'channels:view')) return <NoAccess session={result.session} />;
  const post = await serverGet<SocialPost>(`/v1/social/posts/${encodeURIComponent(id)}`);
  if (!post) notFound();
  const options = await serverGet<ComposerOptions>(`/v1/social/options?brandId=${post.brand.id}`);
  if (!options) notFound();
  return <PostComposer key={`${post.id}-${post.updatedAt}`} post={post} options={options} timeZone={result.session.company?.timeZone ?? 'UTC'} campaignId={null} />;
}
