'use client';

import { NavStrip } from '@whinora/whin-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/i18n/i18n-provider';

/** Company · Brands · Users · Integrations: the settings pages (M00-04, M00-10). */
export function SettingsNav() {
  const { t } = useI18n();
  const pathname = usePathname() ?? '';
  const items = [
    { id: 'company', label: t('settings.nav.company'), href: '/settings/company' },
    { id: 'brands', label: t('settings.nav.brands'), href: '/settings/brands' },
    { id: 'users', label: t('settings.nav.users'), href: '/settings/users' },
    // M00-10: links to WHIN-Finance and WHIN-CRM.
    { id: 'integrations', label: t('integrations.nav'), href: '/settings/integrations' },
  ].map((item) => ({ ...item, current: pathname.startsWith(item.href) }));
  return <NavStrip linkAs={Link} label={t('settings.nav.label')} items={items} />;
}
