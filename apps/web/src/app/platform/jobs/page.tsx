import { notFound } from 'next/navigation';
import { type JobRow, type JobTypeCounts, PlatformJobs } from '@/components/platform/platform-jobs';
import { platformUnlocked } from '@/lib/platform-server';
import { serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Platform admin (M19-02): the job queue, with retry and cancel for failed jobs. */
export default async function PlatformJobsPage() {
  if (!(await platformUnlocked())) return null;
  const answer = await serverGet<{ types: JobTypeCounts[]; items: JobRow[] }>('/v1/platform/jobs');
  if (!answer) notFound();
  return <PlatformJobs types={answer.types} items={answer.items} />;
}
