'use client';

import { buttonClass, Card, Icon, NoPermission } from '@whinora/whin-ui';
import Link from 'next/link';
import { useI18n } from '@/i18n/i18n-provider';
import { roleLabelKey, type SessionInfo } from '@/lib/session';

/**
 * M00-05: shown instead of a page the person's role does not allow (e.g. a shared link). The API
 * refuses the data too; this explains it kindly. The handbook's no-permission state: lock glyph,
 * the words, who to ask, Back to Home. `titleAs="h2"` inside a page that has its own title.
 */
export function NoAccess(props: { session: SessionInfo; titleAs?: 'h1' | 'h2' }) {
  const { t } = useI18n();
  const role = props.session.role ? t(roleLabelKey(props.session.role)) : '';
  return (
    <Card>
      <NoPermission
        titleAs={props.titleAs ?? 'h1'}
        title={t('roles.noAccess.title')}
        text={t('roles.noAccess.text', { role, company: props.session.company?.displayName ?? '' })}
        action={
          <Link className={buttonClass('outline')} href="/">
            <Icon name="home" size={18} />
            {t('roles.noAccess.home')}
          </Link>
        }
      />
    </Card>
  );
}
