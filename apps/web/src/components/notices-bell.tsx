'use client';

import { Icon, Popover } from '@whinora/whin-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Grouping } from '@/i18n/format';
import { formatMoney } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { channelKey } from '@/lib/plans';
import type { PacingAlert } from './spend/pacing';

/**
 * M03-06: the header bell. No notification centre existed yet, so this is a minimal one (working
 * decision): the count of open notices and their list for the person, from GET /v1/bell (today
 * the budget pacing alerts, for people who see budgets). Each opens the plan's Budget tab.
 */
export function NoticesBell(props: { grouping: Grouping }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const [data, setData] = useState<{ count: number; items: PacingAlert[] }>({ count: 0, items: [] });
  useEffect(() => {
    void api<{ count: number; items: PacingAlert[] }>('/v1/bell').then((result) => {
      if (result.ok) setData(result.data);
    });
  }, [pathname]);
  const label = t('bell.title');
  return (
    <Popover
      label={label}
      align="end"
      trigger={(attributes) => (
        <button type="button" className="icon-button plain badge-icon" title={label} {...attributes}>
          <span className="sr-only">{data.count > 0 ? `${label} (${data.count})` : label}</span>
          <Icon name="bell" size={18} />
          {data.count > 0 && (
            <span className="count-dot num" aria-hidden="true">
              {data.count > 99 ? '99+' : data.count}
            </span>
          )}
        </button>
      )}
    >
      {(close) => (
        <div className="bell-panel">
          <p className="bell-title">{label}</p>
          {data.items.length === 0 ? (
            <p className="bell-empty">{t('bell.empty')}</p>
          ) : (
            <ul className="bell-list">
              {data.items.map((item) => (
                <li key={item.id} className={item.status === 'open' ? 'bell-open' : undefined}>
                  <Link href={`/plan/${item.planId}?tab=budget`} onClick={close}>
                    <span className="bell-head">
                      <Icon name="warning" size={16} /> {t(item.level === 'over_forecast' ? 'pacing.level.overForecast' : 'pacing.level.used80')}
                      {item.status === 'acknowledged' && <span className="bell-muted"> · {t('pacing.status.acknowledged')}</span>}
                    </span>
                    <span>{t('bell.item', { plan: item.planName, line: `${item.campaignName} · ${t(channelKey(item.channel))} · ${item.period}` })}</span>
                    <span className="bell-muted">
                      {formatMoney(item.level === 'over_forecast' ? item.forecast : item.used, item.currency, props.grouping)} / {formatMoney(item.budget, item.currency, props.grouping)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Popover>
  );
}
