'use client';

import { NavStrip } from '@whinora/whin-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/i18n/i18n-provider';

/** Company · Brands · Users (M00-04) · Audit log (M00-09, for those who may read it): the settings pages. */
export function SettingsNav(props: { showAudit?: boolean }) {
  const { t } = useI18n();
  const pathname = usePathname() ?? '';
  const items = [
    { id: 'company', label: t('settings.nav.company'), href: '/settings/company' },
    { id: 'brands', label: t('settings.nav.brands'), href: '/settings/brands' },
    { id: 'users', label: t('settings.nav.users'), href: '/settings/users' },
    ...(props.showAudit ? [{ id: 'audit', label: t('audit.nav'), href: '/settings/audit' }] : []),
  ].map((item) => ({ ...item, current: pathname.startsWith(item.href) }));
  return <NavStrip linkAs={Link} label={t('settings.nav.label')} items={items} />;
}
