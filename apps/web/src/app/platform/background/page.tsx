import { notFound } from 'next/navigation';
import { type LoopHealth, PlatformBackground, type SpeedRun, type SubscriberHealth } from '@/components/platform/platform-background';
import { platformUnlocked } from '@/lib/platform-server';
import { serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Platform admin (M19-01): every background loop's last run and whether it is overdue. */
export default async function PlatformBackgroundPage() {
  if (!(await platformUnlocked())) return null;
  const answer = await serverGet<{ items: LoopHealth[]; subscribers: SubscriberHealth[]; oldestOpenTransactionSeconds?: number | null; speedRuns?: SpeedRun[] }>('/v1/platform/background');
  if (!answer) notFound();
  return <PlatformBackground items={answer.items} subscribers={answer.subscribers} oldestOpenTransactionSeconds={answer.oldestOpenTransactionSeconds ?? null} speedRuns={answer.speedRuns ?? []} />;
}
