import { ErrorState } from '@whinora/whin-ui';
import { type Brand, BrandsSettings } from '@/components/settings/brands-settings';
import { getI18n } from '@/i18n/server';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Brands (M00-04). */
export default async function BrandsSettingsPage() {
  const [{ t }, session, brands] = await Promise.all([getI18n(), loadSession(), serverGet<{ items: Brand[] }>('/v1/brands')]);
  if (!brands || session.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  // M00-05: replace with permission brands:manage
  return <BrandsSettings brands={brands.items} canEdit={session.session.role === 'owner'} />;
}
