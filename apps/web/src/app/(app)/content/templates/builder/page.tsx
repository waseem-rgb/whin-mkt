import '../../content.css';
import '../templates.css';
import { notFound } from 'next/navigation';
import { NoAccess } from '@/components/no-access';
import { EmailBuilder } from '@/components/templates/email-builder';
import { LANGS, type Lang } from '@/lib/content';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';
import { CATEGORIES, type Category } from '@/lib/templates';

export const dynamic = 'force-dynamic';

/** M06-02: a new email built from blocks: /content/templates/builder?brand=&language=&category=&name= */
export default async function NewEmailBuilderPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [result, params] = await Promise.all([loadSession(), props.searchParams]);
  if (result.status !== 'signed-in') notFound();
  const session = result.session;
  if (!can(session, 'content:edit')) return <NoAccess session={session} />;
  const pick = (key: string) => (typeof params[key] === 'string' ? (params[key] as string) : '');
  const brands = await serverGet<{ items: { id: string; name: string; status: string }[] }>('/v1/brands');
  const brand = (brands?.items ?? []).find((item) => item.id === pick('brand') && item.status === 'active' && (session.brandIds === null || session.brandIds.includes(item.id)));
  const language = (LANGS as string[]).includes(pick('language')) ? (pick('language') as Lang) : 'en';
  const category = (CATEGORIES as readonly string[]).includes(pick('category')) ? (pick('category') as Category) : 'promotional';
  if (!brand) notFound();
  return <EmailBuilder template={null} target={{ brandId: brand.id, brandName: brand.name, language, category, name: pick('name').slice(0, 120) }} canEditContent />;
}
