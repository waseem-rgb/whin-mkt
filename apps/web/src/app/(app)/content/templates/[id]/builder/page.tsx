import '../../../content.css';
import '../../templates.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { EmailBuilder } from '@/components/templates/email-builder';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import type { TemplateDetail } from '@/lib/templates';

export const dynamic = 'force-dynamic';

/** M06-02: the email builder for an email template: /content/templates/<id>/builder. Other channels: not found. */
export default async function EmailBuilderPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'content:view')) return <NoAccess session={session} />;
  const template = await serverGet<TemplateDetail>(`/v1/templates/${encodeURIComponent(id)}`);
  if (!template || template.channel !== 'email') notFound();
  return <EmailBuilder key={`${template.id}-${template.version}-${template.status}`} template={template} canEditContent={can(session, 'content:edit')} canTestSend={can(session, 'sends:send')} />;
}
