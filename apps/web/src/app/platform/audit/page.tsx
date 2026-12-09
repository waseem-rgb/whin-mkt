import { notFound } from 'next/navigation';
import { type PlatformAuditRow, PlatformAudit } from '@/components/platform/platform-admin';
import { serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Platform admin: what the platform admins did. */
export default async function PlatformAuditPage() {
  const answer = await serverGet<{ items: PlatformAuditRow[] }>('/v1/platform/audit');
  if (!answer) notFound();
  return <PlatformAudit items={answer.items} />;
}
