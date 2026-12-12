'use client';

import { Card, StatusChip } from '@whinora/whin-ui';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import type { DataDrivenInfo } from '@/lib/analytics';

/**
 * M28-01: how the data-driven model learned (the stage, the paths, each campaign's or channel's
 * removal effect) or, when the data is thin, what it still needs. Honest: no figures without data.
 */
export function DataDrivenCard(props: { info: DataDrivenInfo; keyLabel: (key: string) => string }) {
  const { t, locale } = useI18n();
  const info = props.info;
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  const stage = t(`attribution.dd.stage.${info.stage}` as MessageKey);
  return (
    <Card
      title={t('attribution.dd.title')}
      titleAs="h2"
      actions={
        info.status === 'ready' ? (
          <StatusChip tone={info.confidence === 'early' ? 'warning' : 'success'}>{t(info.confidence === 'early' ? 'attribution.dd.early' : 'attribution.dd.confident')}</StatusChip>
        ) : (
          <StatusChip tone="neutral">{t('attribution.dd.notEnough')}</StatusChip>
        )
      }
    >
      <p className="muted">{t('attribution.dd.help')}</p>
      {info.status === 'ready' ? (
        <>
          <p>{t('attribution.dd.learned', { stage, converting: number(info.converting), nonConverting: number(info.nonConverting) })}</p>
          {info.confidence === 'early' && <p className="muted">{t('attribution.dd.earlyHelp')}</p>}
          <div className="analytics-scroll">
            <table className="analytics-table">
              <caption className="sr-only">{t('attribution.dd.effects')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('attribution.dd.col.key')}</th>
                  <th scope="col">{t('attribution.dd.col.effect')}</th>
                  <th scope="col">{t('attribution.dd.col.share')}</th>
                </tr>
              </thead>
              <tbody>
                {info.effects.map((item) => (
                  <tr key={item.key}>
                    <th scope="row">
                      <bdi>{item.label ?? props.keyLabel(item.key)}</bdi>
                    </th>
                    <td className="ltr">{t('analytics.percent', { value: item.effect })}</td>
                    <td className="ltr">{t('analytics.percent', { value: item.share })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <p>{t('attribution.dd.tried', { stage, converting: number(info.converting), nonConverting: number(info.nonConverting) })}</p>
          <ul>
            {info.missing.map((item) => (
              <li key={item.what}>{t(`attribution.dd.missing.${item.what === 'non_converting' ? 'nonConverting' : item.what}` as MessageKey, { have: number(item.have), need: number(item.need) })}</li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
