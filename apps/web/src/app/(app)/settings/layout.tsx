import './settings.css';
import './roles.css';
import { PageHeader } from '@whinora/whin-ui';
import type { ReactNode } from 'react';
import { SettingsNav } from '@/components/settings/settings-nav';
import { getI18n } from '@/i18n/server';
import { loadSession } from '@/lib/request-context';

/** Settings (M00-04): the company, its brands and its people. */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  const permissions = result.status === 'signed-in' ? result.session.permissions : [];
  return (
    <>
      <div className="settings-head">
        <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
        <SettingsNav permissions={permissions} />
      </div>
      {children}
    </>
  );
}
