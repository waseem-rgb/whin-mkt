import { notFound } from 'next/navigation';
import { type PlatformOverviewData, PlatformOverview } from '@/components/platform/platform-admin';
import { serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Platform admin: the site's figures, the sign-up switch, the mailbox and the site reset. */
export default async function PlatformPage() {
  const overview = await serverGet<PlatformOverviewData>('/v1/platform/overview');
  if (!overview) notFound();
  return <PlatformOverview initial={overview} />;
}
