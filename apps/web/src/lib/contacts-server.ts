// Server only: what the contact screens need besides their own data (brands, possible owners,
// custom fields), read as the visitor.
import type { FormContext } from '@/components/contacts/contact-form';
import { can } from '@/lib/permissions';
import { serverGet } from '@/lib/request-context';
import type { SessionInfo } from '@/lib/session';
import type { CustomField } from './contacts';

export async function loadFormContext(session: SessionInfo): Promise<FormContext> {
  const [brands, members, fields] = await Promise.all([
    serverGet<{ items: { id: string; name: string; status: string }[] }>('/v1/brands'),
    can(session, 'users:view') ? serverGet<{ items: { userId: string; name: string; role: string }[] }>('/v1/members') : Promise.resolve(null),
    serverGet<{ items: CustomField[] }>('/v1/contacts/custom-fields'),
  ]);
  return {
    brands: (brands?.items ?? []).filter((brand) => brand.status === 'active').map(({ id, name }) => ({ id, name })),
    // Viewers cannot work contacts, so they are not offered as owners (WF review).
    owners: (members?.items ?? []).filter((member) => member.role !== 'viewer').map((member) => ({ id: member.userId, name: member.name })),
    fields: fields?.items ?? [],
  };
}
