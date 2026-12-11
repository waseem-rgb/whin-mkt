import '../../content.css';
import '../templates.css';
import '../../studio/studio.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { TemplateEditor } from '@/components/templates/template-editor';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { TemplateDetail } from '@/lib/templates';

export const dynamic = 'force-dynamic';

/** One template (M05-03, M05-04): /content/templates/<id>. Another company's template is "not found". */
export default async function TemplatePage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const template = await serverGet<TemplateDetail>(`/v1/templates/${encodeURIComponent(id)}`);
  if (!template) notFound();
  return <TemplateEditor key={`${template.id}-${template.version}-${template.status}`} template={template} timeZone={session.company?.timeZone ?? 'UTC'} canEditContent={can(session, 'content:edit')} />;
}
