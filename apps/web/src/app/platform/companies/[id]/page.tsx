import { notFound } from 'next/navigation';
import { type PlatformCompanyDetail, PlatformCompany } from '@/components/platform/platform-admin';
import { serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Platform admin: one company, its people and roles; switch it off or delete it. */
export default async function PlatformCompanyPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const company = await serverGet<PlatformCompanyDetail>(`/v1/platform/companies/${encodeURIComponent(id)}`);
  if (!company) notFound();
  return <PlatformCompany initial={company} />;
}
