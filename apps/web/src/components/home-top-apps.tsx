'use client';

import { AppTile, TopAppsCard } from '@whinora/whin-ui';
import Link from 'next/link';
import { useI18n } from '@/i18n/i18n-provider';
import { appLabelKey } from '@/lib/apps';
import { useShell } from './app-shell';

/**
 * Home's Top apps: the person's Favourites as tiles, then "All apps" (opens the Menu). An app that
 * is not built yet opens the Menu too, where it shows as "Coming soon".
 */
export function HomeTopApps() {
  const { t } = useI18n();
  const shell = useShell();
  if (!shell) return null;
  return (
    <TopAppsCard title={t('home.topApps')}>
      {shell.favourites.map((app) =>
        app.delivered ? (
          <AppTile key={app.id} linkAs={Link} name={t(appLabelKey(app))} icon={app.icon} hue={app.hue} href={app.href} />
        ) : (
          <AppTile key={app.id} name={t(appLabelKey(app))} icon={app.icon} hue={app.hue} onOpen={shell.openMenu} />
        ),
      )}
      <AppTile name={t('home.allApps')} icon="app" onOpen={shell.openMenu} />
    </TopAppsCard>
  );
}
