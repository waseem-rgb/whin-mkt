import './settings.css';
import { PageHeader } from '@whinora/whin-ui';
import type { ReactNode } from 'react';
import { SettingsNav } from '@/components/settings/settings-nav';
import { getI18n } from '@/i18n/server';

/** Settings (M00-04): the company, its brands and its people. */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const { t } = await getI18n();
  return (
    <>
      <div className="settings-head">
        <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
        <SettingsNav />
      </div>
      {children}
    </>
  );
}
