'use client';

import { PageHeader } from '@whinora/whin-ui';
import Link from 'next/link';
import { useI18n } from '@/i18n/i18n-provider';
import type { SendOptions } from '@/lib/sends';
import { SendSetup } from './email-send';

/** /campaigns/sends/new: the set-up form; saving makes a draft and opens it. */
export function NewEmailSend(props: { options: SendOptions }) {
  const { t } = useI18n();
  const activity = props.options.activity;
  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('sends.new.title')}
        breadcrumbs={[
          { label: t('campaigns.title'), href: '/campaigns' },
          ...(activity ? [{ label: activity.campaign.name, href: `/campaigns/${activity.campaign.id}?tab=activities` }] : []),
          { label: t('sends.list.title'), href: '/campaigns/sends' },
          { label: t('sends.new.title') },
        ]}
      />
      <div className="send-stack">
        <SendSetup options={props.options} send={null} readOnly={false} />
      </div>
    </>
  );
}
