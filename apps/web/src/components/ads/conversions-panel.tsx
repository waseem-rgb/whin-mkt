'use client';

import { Button, Card, CheckboxField, DataGrid, EmptyState, StatusChip, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { type Grouping, formatMoney, formatNumber } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { CONVERSION_TONES, type ConversionAccount, type ConversionEvent, type ConversionItem, type ConversionsAnswer, type ConversionUpload, codePart, UPLOAD_TONES } from '@/lib/ads';
import { api } from '@/lib/api-client';

/**
 * M13-03: offline conversions. Per ad account: on or off, which events (lead, qualified, won, paid)
 * are sent back, the upload log (sent / failed / left out, account errors) and the latest events with
 * their per-event error and Retry. Only hashed identifiers and click ids leave WHIN-MKT, only with the
 * consent the country pack asks (WD-177). Changing needs integrations:manage; values need budget:view.
 */
export function ConversionsPanel(props: { initial: ConversionsAnswer; timeZone: string; grouping: Grouping }) {
  const { t } = useI18n();
  const toast = useToast();
  const [answer, setAnswer] = useState(props.initial);
  const [busy, setBusy] = useState<string | null>(null);
  const when = (value: string) => formatDateTime(t, value, props.timeZone);
  const n = (value: number) => formatNumber(value, props.grouping);
  const eventName = (event: ConversionEvent) => t(`ads.conversions.event.${event}` as MessageKey);
  const reasonText = (code: string) => t(`ads.conversions.reason.${codePart(code)}` as MessageKey);
  const platform = (account: { platform: string; name: string }) => `${t(`ads.platform.${account.platform}` as MessageKey)} · ${account.name}`;

  async function call(key: string, path: string, method: 'PUT' | 'POST', body?: unknown, done?: string) {
    setBusy(key);
    const result = await api<ConversionsAnswer & { result?: { sent: number; failed: number } }>(path, { method, ...(body === undefined ? {} : { body }) });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.fields[0]?.message ?? result.problem.message });
    setAnswer(result.data);
    if (done) toast.show({ tone: 'success', message: done });
  }

  const save = (account: ConversionAccount, change: { enabled?: boolean; events?: ConversionEvent[] }) => void call(`save:${account.id}`, `/v1/ads/accounts/${account.id}/conversions`, 'PUT', change, t('ads.conversions.saved'));

  return (
    <div className="ads-stack ads-section">
      <p className="ads-muted">{t('ads.conversions.intro')}</p>
      <p className="ads-banner">{t('ads.conversions.privacy')}</p>
      {!answer.financeLinked && <p className="ads-muted">{t('ads.conversions.noFinance')}</p>}
      {answer.accounts.length === 0 ? (
        <EmptyState title={t('ads.conversions.emptyTitle')} text={t('ads.conversions.emptyText')} />
      ) : (
        <div className="ads-cards">
          {answer.accounts.map((account) => (
            <Card
              key={account.id}
              title={platform(account)}
              titleAs="h3"
              actions={
                answer.canManage && account.enabled && account.state === 'connected' ? (
                  <Button size="sm" icon="upload" loading={busy === `up:${account.id}`} onClick={() => void call(`up:${account.id}`, `/v1/ads/accounts/${account.id}/conversions/upload`, 'POST', undefined, t('ads.conversions.uploaded'))}>
                    {t('ads.conversions.uploadNow')}
                  </Button>
                ) : undefined
              }
            >
              <div className="ads-stack">
                <p className="ads-muted">
                  {account.brand.name} · {t('ads.conversions.api', { api: account.api })} · {t('ads.conversions.window', { days: n(account.windowDays) })}
                </p>
                {account.failingUploads >= 3 && (
                  <p className="ads-error" role="status">
                    {t('ads.conversions.failing', { count: n(account.failingUploads) })}
                  </p>
                )}
                <CheckboxField label={t('ads.conversions.enabled')} checked={account.enabled} disabled={!answer.canManage || busy !== null} onChange={(event) => save(account, { enabled: event.target.checked })} />
                <fieldset className="ads-fieldset">
                  <legend>{t('ads.conversions.events')}</legend>
                  <div className="ads-inline">
                    {answer.events.map((event) => (
                      <CheckboxField
                        key={event}
                        label={t('ads.conversions.eventWithName', { event: eventName(event), name: account.eventNames[event] })}
                        checked={account.sendEvents.includes(event)}
                        disabled={!answer.canManage || busy !== null || (account.sendEvents.length === 1 && account.sendEvents.includes(event))}
                        onChange={(input) => save(account, { events: input.target.checked ? [...account.sendEvents, event] : account.sendEvents.filter((one) => one !== event) })}
                      />
                    ))}
                  </div>
                </fieldset>
                <p className="ads-inline">
                  <StatusChip tone="success">{t('ads.conversions.count.sent', { count: n(account.last30.sent) })}</StatusChip>
                  <StatusChip tone="info">{t('ads.conversions.count.pending', { count: n(account.last30.pending) })}</StatusChip>
                  <StatusChip tone="error">{t('ads.conversions.count.failed', { count: n(account.last30.failed) })}</StatusChip>
                  <StatusChip tone="neutral">{t('ads.conversions.count.skipped', { count: n(account.last30.skipped) })}</StatusChip>
                </p>
                {account.updatedBy && account.updatedAt && <p className="ads-muted">{t('ads.conversions.updatedBy', { name: account.updatedBy, when: when(account.updatedAt) })}</p>}
              </div>
            </Card>
          ))}
        </div>
      )}

      <h2 className="ads-heading">{t('ads.conversions.uploads')}</h2>
      {answer.uploads.length === 0 ? (
        <p className="ads-muted">{t('ads.conversions.noUploads')}</p>
      ) : (
        <DataGrid
          label={t('ads.conversions.uploads')}
          rows={answer.uploads}
          rowKey={(row) => row.id}
          columns={[
            { id: 'at', header: t('ads.conversions.at'), value: (row: ConversionUpload) => row.at, render: (row: ConversionUpload) => when(row.at), mobile: 'title', sortable: true },
            { id: 'account', header: t('ads.campaign.account'), value: (row: ConversionUpload) => platform(row.account), mobile: 'subtitle' },
            { id: 'trigger', header: t('ads.conversions.trigger'), value: (row: ConversionUpload) => t(`ads.conversions.trigger.${row.trigger}` as MessageKey), desktopOnly: true },
            {
              id: 'counts',
              header: t('ads.conversions.result'),
              value: (row: ConversionUpload) => row.sent,
              render: (row: ConversionUpload) => <span className="ads-number">{t('ads.conversions.counts', { sent: n(row.sent), failed: n(row.failed), skipped: n(row.skipped), duplicates: n(row.duplicates) })}</span>,
            },
            {
              id: 'status',
              header: t('ads.campaign.status'),
              value: (row: ConversionUpload) => row.status,
              render: (row: ConversionUpload) => (
                <span className="ads-inline">
                  <StatusChip tone={UPLOAD_TONES[row.status]}>{t(`ads.conversions.upload.${row.status}` as MessageKey)}</StatusChip>
                  {row.error && <span className="ads-error">{reasonText(row.error)}</span>}
                </span>
              ),
              mobile: true,
            },
          ]}
        />
      )}

      <h2 className="ads-heading">{t('ads.conversions.items')}</h2>
      {answer.items.length === 0 ? (
        <p className="ads-muted">{t('ads.conversions.noItems')}</p>
      ) : (
        <DataGrid
          label={t('ads.conversions.items')}
          rows={answer.items}
          rowKey={(row) => row.id}
          columns={[
            { id: 'lead', header: t('ads.conversions.lead'), value: (row: ConversionItem) => row.lead.title, render: (row: ConversionItem) => <bdi>{row.lead.title}</bdi>, mobile: 'title', sortable: true },
            { id: 'event', header: t('ads.conversions.event'), value: (row: ConversionItem) => eventName(row.event), mobile: 'subtitle', sortable: true },
            { id: 'account', header: t('ads.campaign.account'), value: (row: ConversionItem) => platform(row.account), desktopOnly: true },
            { id: 'when', header: t('ads.conversions.occurred'), value: (row: ConversionItem) => row.occurredAt, render: (row: ConversionItem) => when(row.occurredAt), desktopOnly: true, sortable: true },
            {
              id: 'value',
              header: t('ads.conversions.value'),
              value: (row: ConversionItem) => Number(row.value ?? 0),
              render: (row: ConversionItem) => <span className="ads-number">{row.value !== null && row.currency ? formatMoney(row.value, row.currency, props.grouping) : ''}</span>,
              desktopOnly: true,
              align: 'end' as const,
            },
            {
              id: 'matched',
              header: t('ads.conversions.matched'),
              value: (row: ConversionItem) => row.matchedWith.join(', '),
              render: (row: ConversionItem) => row.matchedWith.map((one) => t(`ads.conversions.match.${codePart(one)}` as MessageKey)).join(', '),
              desktopOnly: true,
            },
            {
              id: 'status',
              header: t('ads.campaign.status'),
              value: (row: ConversionItem) => row.status,
              render: (row: ConversionItem) => (
                <span className="ads-inline">
                  <StatusChip tone={CONVERSION_TONES[row.status]}>{t(`ads.conversions.status.${row.status}` as MessageKey)}</StatusChip>
                  {row.reason && row.status !== 'sent' && <span className={row.status === 'failed' ? 'ads-error' : 'ads-muted'}>{reasonText(row.reason)}</span>}
                  {row.status === 'pending' && row.nextAttemptAt && row.attempts > 0 && <span className="ads-muted">{t('ads.conversions.nextTry', { when: when(row.nextAttemptAt) })}</span>}
                  {row.status === 'failed' && answer.canManage && (
                    <Button size="sm" variant="tertiary" icon="refresh" loading={busy === `retry:${row.id}`} onClick={() => void call(`retry:${row.id}`, `/v1/ads/conversions/${row.id}/retry`, 'POST', undefined, t('ads.conversions.retried'))}>
                      {t('ads.conversions.retry')}
                    </Button>
                  )}
                </span>
              ),
              mobile: true,
            },
          ]}
        />
      )}
    </div>
  );
}
