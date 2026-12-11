'use client';

import { Button, Card, FactList, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatNumber as formatGrouped, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';

type Level = 'ok' | 'warn' | 'pause';
export type DeliverabilityItem = {
  configId: string;
  brand: { id: string; name: string };
  provider: string;
  mode: 'mock' | 'live';
  ip: { mode: 'shared' | 'dedicated'; pool: string | null };
  counts: { sent: number; delivered: number; hardBounces: number; softBounces: number; complaints: number };
  rates: { delivered: number | null; hardBounces: number | null; complaints: number | null };
  levels: { hardBounces: Level; complaints: Level };
  enoughVolume: boolean;
  paused: { at: string; reason: 'complaints' | 'hard_bounces' } | null;
  since: string;
  domains: { domain: string; status: string; warmup: { day: number | null; todayLimit: number | null; finished: boolean; days: number } | null; reputation: { source: string; google: string; microsoft: string } }[];
  whatsapp: { phone: string; quality: string | null; limit: string | null; status: string }[];
  sms: { sent: number; delivered: number; failed: number; deliveredRate: number | null };
};
export type DeliverabilityAnswer = {
  thresholds: { complaints: { warn: number; pause: number }; hardBounces: { warn: number; pause: number } };
  items: DeliverabilityItem[];
  canChange: boolean;
  practice: boolean;
};

const TONE: Record<Level, 'success' | 'warning' | 'error'> = { ok: 'success', warn: 'warning', pause: 'error' };
const REPUTATION_TONE: Record<string, 'success' | 'warning' | 'error' | 'neutral'> = { high: 'success', green: 'success', medium: 'warning', yellow: 'warning', low: 'warning', bad: 'error', red: 'error' };

/**
 * Settings › Sending › Deliverability (M20-14): per brand, the last 7 days' delivered, hard-bounce and
 * complaint rates against the lines, the IP, each domain's warm-up and reputation, WhatsApp quality
 * and SMS delivery. Over a pause line promotional email stops; integrations:manage resumes it.
 */
export function DeliverabilityCard(props: { initial: DeliverabilityAnswer; grouping: Grouping }) {
  const { t } = useI18n();
  const formatNumber = (value: number) => formatGrouped(value, props.grouping, Number.isInteger(value) ? 0 : 2);
  const toast = useToast();
  const [data, setData] = useState(props.initial);
  const percent = (value: number | null) => (value === null ? '–' : `${formatNumber(Math.round(value * 10_000) / 100)} %`);

  async function call(path: string, method: 'POST' | 'PUT', body?: unknown) {
    const answer = await api<DeliverabilityAnswer>(path, { method, body });
    if (!answer.ok) {
      toast.show({ tone: 'error', message: answer.problem.message || t('sending.deliverability.failed') });
      return false;
    }
    setData(answer.data);
    return true;
  }

  return (
    <Card
      title={t('sending.deliverability.title')}
      icon="mail"
      actions={
        data.canChange ? (
          <Button icon="refresh" onClick={() => void call('/v1/sending/deliverability/check', 'POST')}>
            {t('sending.deliverability.checkNow')}
          </Button>
        ) : undefined
      }
    >
      <p className="muted settings-note">
        {t('sending.deliverability.intro', { complaintsWarn: percent(data.thresholds.complaints.warn), complaintsPause: percent(data.thresholds.complaints.pause), bouncesWarn: percent(data.thresholds.hardBounces.warn), bouncesPause: percent(data.thresholds.hardBounces.pause) })}
      </p>
      {data.items.length === 0 && <p className="muted">{t('sending.deliverability.none')}</p>}
      {data.items.map((item) => (
        <BrandBlock key={item.configId} item={item} canChange={data.canChange} practice={data.practice} percent={percent} count={(value) => formatNumber(value)} call={call} />
      ))}
    </Card>
  );
}

/** Calls the API; true when it answered OK (the card then refreshes). */
type CallApi = { (path: string, method: 'POST' | 'PUT', body?: unknown): Promise<boolean> };

function BrandBlock(props: { item: DeliverabilityItem; canChange: boolean; practice: boolean; percent: (value: number | null) => string; count: (value: number) => string; call: CallApi }) {
  const { t } = useI18n();
  const toast = useToast();
  const { item, percent } = props;
  const formatNumber = props.count;
  const [pool, setPool] = useState(item.ip.pool ?? '');
  const [poolError, setPoolError] = useState<string | undefined>(undefined);
  const base = `/v1/sending/deliverability/${item.configId}`;
  const rate = (value: number | null, level: Level) => <StatusChip tone={TONE[level]}>{`${percent(value)} · ${t(`sending.deliverability.level.${level}` as MessageKey)}`}</StatusChip>;

  async function savePool() {
    const answer = await api(`${base}/ip`, { method: 'PUT', body: { pool: pool.trim() || null } });
    if (!answer.ok) return setPoolError(fieldErrors(answer.problem).pool ?? answer.problem.message);
    setPoolError(undefined);
    toast.show({ tone: 'success', message: t('sending.deliverability.poolSaved') });
  }

  return (
    <section className="settings-stack" aria-label={item.brand.name}>
      <h3>
        <bdi>{item.brand.name}</bdi>{' '}
        {item.paused ? <StatusChip tone="error">{t(`sending.deliverability.paused.${item.paused.reason === 'complaints' ? 'complaints' : 'bounces'}`)}</StatusChip> : <StatusChip tone="success">{t('sending.deliverability.sending')}</StatusChip>}
      </h3>
      <FactList
        facts={[
          { id: 'sent', label: t('sending.deliverability.sent'), value: formatNumber(item.counts.sent) },
          { id: 'delivered', label: t('sending.deliverability.delivered'), value: percent(item.rates.delivered) },
          { id: 'bounces', label: t('sending.deliverability.hardBounces'), value: rate(item.rates.hardBounces, item.levels.hardBounces) },
          { id: 'complaints', label: t('sending.deliverability.complaints'), value: rate(item.rates.complaints, item.levels.complaints) },
          { id: 'ip', label: t('sending.deliverability.ip'), value: item.ip.mode === 'dedicated' ? t('sending.deliverability.ipDedicated', { pool: item.ip.pool ?? '–' }) : t('sending.deliverability.ipShared') },
          { id: 'sms', label: t('sending.deliverability.sms'), value: item.sms.sent ? t('sending.deliverability.smsRate', { rate: percent(item.sms.deliveredRate), sent: formatNumber(item.sms.sent) }) : '–' },
          { id: 'whatsapp', label: t('sending.deliverability.whatsapp'), value: item.whatsapp.length ? item.whatsapp.map((number) => `${number.phone}: ${number.quality ?? '–'}`).join(' · ') : '–', ltr: true },
        ]}
      />
      {!item.enoughVolume && <p className="muted">{t('sending.deliverability.lowVolume')}</p>}
      {item.domains.map((domain) => (
        <FactList
          key={domain.domain}
          facts={[
            { id: 'domain', label: t('sending.deliverability.domain'), value: domain.domain, ltr: true },
            { id: 'warmup', label: t('sending.deliverability.warmup'), value: !domain.warmup ? t('sending.deliverability.warmupNone') : domain.warmup.finished ? t('sending.deliverability.warmupDone') : domain.warmup.day === null ? t('sending.deliverability.warmupWaiting') : t('sending.deliverability.warmupDay', { day: domain.warmup.day, days: domain.warmup.days, limit: formatNumber(domain.warmup.todayLimit ?? 0) }) },
            { id: 'google', label: t('sending.deliverability.google'), value: <StatusChip tone={REPUTATION_TONE[domain.reputation.google] ?? 'neutral'}>{t(`sending.deliverability.reputation.${domain.reputation.google}` as MessageKey)}</StatusChip> },
            { id: 'microsoft', label: t('sending.deliverability.microsoft'), value: <StatusChip tone={REPUTATION_TONE[domain.reputation.microsoft] ?? 'neutral'}>{t(`sending.deliverability.reputation.${domain.reputation.microsoft}` as MessageKey)}</StatusChip> },
          ]}
        />
      ))}
      {item.domains.length > 0 && <p className="muted">{t('sending.deliverability.practiceFeed')}</p>}
      {props.canChange && (
        <div className="settings-stack">
          {item.paused && (
            <Button variant="primary" icon="undo" onClick={() => void props.call(`${base}/resume`, 'POST').then((ok) => ok && toast.show({ tone: 'success', message: t('sending.deliverability.resumed') }))}>
              {t('sending.deliverability.resume')}
            </Button>
          )}
          {item.ip.mode === 'dedicated' && (
            <>
              <TextField label={t('sending.deliverability.pool')} help={t('sending.deliverability.poolHelp')} value={pool} error={poolError} onChange={(event) => setPool(event.target.value)} dir="ltr" />
              <Button icon="save" onClick={() => void savePool()}>
                {t('sending.deliverability.savePool')}
              </Button>
            </>
          )}
          {props.practice && item.mode === 'mock' && (
            <Button icon="warning" onClick={() => void props.call(`${base}/simulate`, 'POST', { delivered: 1000, complaints: 5 })}>
              {t('sending.deliverability.simulate')}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
