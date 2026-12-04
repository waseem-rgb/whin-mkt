// Server only: what the list and segment screens need (brands the person may use, owners, custom
// fields, the lists and segments a rule may reference), read as the visitor.
import type { BuilderContext } from '@/components/segments/segment-builder';
import { can } from '@/lib/permissions';
import { serverGet } from '@/lib/request-context';
import type { SessionInfo } from '@/lib/session';
import type { CustomField } from './contacts';
import type { Segment } from './segments';

export async function loadBuilderContext(session: SessionInfo, exceptId?: string): Promise<BuilderContext> {
  const [brands, members, fields, lists, segments] = await Promise.all([
    serverGet<{ items: { id: string; name: string; status: string }[] }>('/v1/brands'),
    can(session, 'users:view') ? serverGet<{ items: { userId: string; name: string }[] }>('/v1/members') : Promise.resolve(null),
    can(session, 'contacts:view') ? serverGet<{ items: CustomField[] }>('/v1/contacts/custom-fields') : Promise.resolve(null),
    serverGet<{ items: Segment[] }>('/v1/lists'),
    serverGet<{ items: Segment[] }>('/v1/segments'),
  ]);
  const allowed = session.brandIds;
  return {
    brands: (brands?.items ?? []).filter((brand) => brand.status === 'active' && (!allowed || allowed.includes(brand.id))).map(({ id, name }) => ({ id, name })),
    owners: (members?.items ?? []).map((member) => ({ id: member.userId, name: member.name })),
    fields: fields?.items ?? [],
    references: [...(lists?.items ?? []), ...(segments?.items ?? [])].filter((item) => item.id !== exceptId).map(({ id, kind, name }) => ({ id, kind, name })),
    scores: can(session, 'scores:view'),
  };
}
