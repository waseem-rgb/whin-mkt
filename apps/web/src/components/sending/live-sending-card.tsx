'use client';

import { Button, Card, ConfirmDialog, StatusChip, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';

export type LiveSendingAnswer = { liveSending: boolean; changedBy: string | null; changedAt: string | null; pilot: boolean; canChange: boolean };

/**
 * Settings › Sending › Live sending (M20-01): the company's switch, off by default. Only an Owner
 * changes it, after typing the company name; a test (pilot) site keeps it off.
 */
export function LiveSendingCard(props: { initial: LiveSendingAnswer; companyName: string; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState(props.initial);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  async function change(on: boolean) {
    setBusy(true);
    const result = await api<LiveSendingAnswer>('/v1/sending/live', { method: 'PUT', body: on ? { on, confirm: props.companyName } : { on } });
    setBusy(false);
    setConfirming(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('sending.live.saveFailed') });
      return;
    }
    setData(result.data);
    toast.show({ tone: 'success', message: on ? t('sending.live.nowOn') : t('sending.live.nowOff') });
  }

  return (
    <Card
      title={t('sending.live.title')}
      icon="submit"
      actions={<StatusChip tone={data.liveSending ? 'warning' : 'neutral'}>{data.liveSending ? t('sending.live.on') : t('sending.live.off')}</StatusChip>}
    >
      <p className="settings-note">{data.liveSending ? t('sending.live.onText') : t('sending.live.offText')}</p>
      {data.pilot && <p className="muted settings-note">{t('sending.live.pilot')}</p>}
      {data.changedAt && (
        <p className="muted small">{t('sending.live.changed', { name: data.changedBy ?? '', when: formatDateTime(t, data.changedAt, props.timeZone) })}</p>
      )}
      {!data.canChange && !data.pilot && <p className="muted small">{t('sending.live.ownerOnly')}</p>}
      {data.canChange && (
        <div className="settings-actions">
          {data.liveSending ? (
            <Button onClick={() => void change(false)} loading={busy}>
              {t('sending.live.switchOff')}
            </Button>
          ) : (
            <Button variant="primary" onClick={() => setConfirming(true)}>
              {t('sending.live.switchOn')}
            </Button>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void change(true)}
        title={t('sending.live.confirmTitle')}
        description={t('sending.live.confirmText', { name: props.companyName })}
        confirmLabel={t('sending.live.switchOn')}
        typeToConfirm={props.companyName}
        busy={busy}
      />
    </Card>
  );
}
