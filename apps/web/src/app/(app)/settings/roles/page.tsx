import { ErrorState } from '@whinora/whin-ui';
import { CampaignApprovalRules } from '@/components/campaigns/approval-rules';
import { NoAccess } from '@/components/no-access';
import { type RolesAnswer, RolesSettings } from '@/components/settings/roles-settings';
import { getI18n } from '@/i18n/server';
import type { ApprovalRules } from '@/lib/campaigns';
import { can } from '@/lib/permissions';
import { loadSession, serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

/** Settings → Roles & limits (M00-05): approval limits (Owners edit) and the permission matrix. */
export default async function RolesSettingsPage() {
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('settings.error.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'users:view')) return <NoAccess session={session} titleAs="h2" />;
  const [roles, campaignRules] = await Promise.all([serverGet<RolesAnswer>('/v1/roles'), can(session, 'campaigns:view') ? serverGet<ApprovalRules>('/v1/campaigns/approval-rules') : Promise.resolve(null)]);
  if (!roles || !session.company) return <ErrorState title={t('settings.error.loadFailed')} />;
  return (
    <>
      <RolesSettings roles={roles} canEdit={can(session, 'limits:edit')} numberFormat={session.company.numberFormat} />
      {/* M04-04: the company's campaign approval rules. */}
      {campaignRules && <CampaignApprovalRules rules={campaignRules} />}
    </>
  );
}
