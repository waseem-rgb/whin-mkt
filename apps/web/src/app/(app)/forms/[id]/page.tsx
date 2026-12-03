import '../../../f/forms-public.css';
import '../forms.css';
import { notFound } from 'next/navigation';
import { FormBuilder } from '@/components/forms/form-builder';
import { NoAccess } from '@/components/no-access';
import type { FormDetail, FormOptions } from '@/lib/forms';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** One form (M08-01): the builder, Share and Answers. Another company's or brand's form is "not found". */
export default async function FormPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const [detail, options] = await Promise.all([serverGet<FormDetail>(`/v1/forms/${encodeURIComponent(id)}`), serverGet<FormOptions>('/v1/forms/options')]);
  if (!detail || !options) notFound();
  return (
    <FormBuilder
      key={detail.id}
      initial={detail}
      options={options}
      canEdit={can(session, 'content:edit')}
      canExport={can(session, 'contacts:view') && can(session, 'contacts:export')}
      timeZone={session.company?.timeZone ?? 'UTC'}
    />
  );
}
