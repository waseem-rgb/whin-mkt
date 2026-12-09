import { notFound } from 'next/navigation';
import { type PlatformCompanyRow, PlatformCompanies } from '@/components/platform/platform-admin';
import { platformUnlocked } from '@/lib/platform-server';
import { serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Platform admin: every company on the site. */
export default async function PlatformCompaniesPage() {
  // Until the authenticator step is done the layout shows it instead.
  if (!(await platformUnlocked())) return null;
  const answer = await serverGet<{ items: PlatformCompanyRow[] }>('/v1/platform/companies');
  if (!answer) notFound();
  return <PlatformCompanies items={answer.items} />;
}
