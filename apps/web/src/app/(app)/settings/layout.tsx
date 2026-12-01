import './settings.css';
import { PageHeader } from '@whinora/whin-ui';
import type { ReactNode } from 'react';
import { SettingsNav } from '@/components/settings/settings-nav';
import { getI18n } from '@/i18n/server';
import { loadSession } from '@/lib/request-context';

/** Settings (M00-04): the company, its brands and its people. */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const [{ t }, session] = await Promise.all([getI18n(), loadSession()]);
  // M00-05: permission audit:view
  const showAudit = session.status === 'signed-in' && session.session.role === 'owner';
  return (
    <>
      <div className="settings-head">
        <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />
        <SettingsNav showAudit={showAudit} />
      </div>
      {children}
    </>
  );
}
