'use client';

import { NavStrip } from '@whinora/whin-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/i18n/i18n-provider';

/** Content & assets: Asset library · Brand kits (M05-01, M05-02) · Templates (M05-03). */
export function ContentNav() {
  const { t } = useI18n();
  const pathname = usePathname() ?? '';
  const kits = pathname.startsWith('/content/brand-kit');
  const templates = pathname.startsWith('/content/templates');
  // M23: the Content Studio.
  const studio = pathname.startsWith('/content/studio');
  return (
    <NavStrip
      linkAs={Link}
      label={t('content.nav.label')}
      items={[
        { id: 'assets', label: t('content.nav.assets'), href: '/content', current: !kits && !templates && !studio },
        { id: 'templates', label: t('content.nav.templates'), href: '/content/templates', current: templates },
        { id: 'kits', label: t('content.nav.kits'), href: '/content/brand-kit', current: kits },
        { id: 'studio', label: t('studio.nav'), href: '/content/studio', current: studio },
      ]}
    />
  );
}
