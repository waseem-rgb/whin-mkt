import { notFound } from 'next/navigation';
import { type PlatformAuditRow, PlatformAudit } from '@/components/platform/platform-admin';
import { platformUnlocked } from '@/lib/platform-server';
import { serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Platform admin: what the platform admins did. */
export default async function PlatformAuditPage() {
  // Until the authenticator step is done the layout shows it instead.
  if (!(await platformUnlocked())) return null;
  const answer = await serverGet<{ items: PlatformAuditRow[] }>('/v1/platform/audit');
  if (!answer) notFound();
  return <PlatformAudit items={answer.items} />;
}
