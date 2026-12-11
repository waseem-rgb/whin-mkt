'use client';

import { Button, Card, CheckboxField, FactList, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';

export type SendRules = {
  enabled: boolean;
  perDay: number | null;
  perWeek: number | null;
  channelPerDay: Record<string, number>;
  quietHours: { start: string; end: string } | null;
  dedupHours: number;
};
export type SendRulesAnswer = {
  rules: SendRules;
  saved: boolean;
  changedBy: string | null;
  changedAt: string | null;
  recommended: SendRules;
  canChange: boolean;
  stats: { days: number; allow: number; defer: number; block: number; byCode: Array<{ code: string; count: number }> };
};

const REASON_KEYS: Record<string, MessageKey> = {
  governor_cap_day: 'sending.rules.reason.capDay',
  governor_cap_week: 'sending.rules.reason.capWeek',
  governor_cap_channel: 'sending.rules.reason.capChannel',
  governor_quiet_hours: 'sending.rules.reason.quietHours',
  governor_duplicate: 'sending.rules.reason.duplicate',
};

const numberText = (value: number | null) => (value === null ? '' : String(value));
const toNumber = (text: string): number | null | 'bad' => {
  if (!text.trim()) return null;
  return /^\d+$/.test(text.trim()) ? Number(text.trim()) : 'bad';
};

/**
 * Settings › Sending › Send rules (M20-11): the Send Governor — one cap on marketing messages per
 * person across ALL channels (24 hours and 7 days), quiet hours on the person's own clock, the
 * duplicate window, and what it decided in the last 7 days. company:edit changes them (audited).
 */
export function SendRulesCard(props: { initial: SendRulesAnswer; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState(props.initial);
  const [enabled, setEnabled] = useState(data.rules.enabled);
  const [perDay, setPerDay] = useState(numberText(data.rules.perDay));
  const [perWeek, setPerWeek] = useState(numberText(data.rules.perWeek));
  const [quietOn, setQuietOn] = useState(data.rules.quietHours !== null);
  const [start, setStart] = useState(data.rules.quietHours?.start ?? data.recommended.quietHours?.start ?? '21:00');
  const [end, setEnd] = useState(data.rules.quietHours?.end ?? data.recommended.quietHours?.end ?? '09:00');
  const [dedup, setDedup] = useState(String(data.rules.dedupHours));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function save() {
    const problems: Record<string, string> = {};
    const day = toNumber(perDay);
    const week = toNumber(perWeek);
    const hours = toNumber(dedup);
    if (day === 'bad') problems.perDay = t('sending.rules.wholeNumber');
    if (week === 'bad') problems.perWeek = t('sending.rules.wholeNumber');
    if (hours === 'bad' || hours === null) problems.dedupHours = t('sending.rules.wholeNumber');
    if (quietOn && !/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) problems.start = t('sending.rules.clock');
    if (quietOn && !/^([01]\d|2[0-3]):[0-5]\d$/.test(end)) problems.end = t('sending.rules.clock');
    setErrors(problems);
    if (Object.keys(problems).length) return;
    setBusy(true);
    const body = { enabled, perDay: day, perWeek: week, channelPerDay: data.rules.channelPerDay, quietHours: quietOn ? { start, end } : null, dedupHours: hours };
    const result = await api<SendRulesAnswer>('/v1/sending/rules', { method: 'PUT', body });
    setBusy(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('sending.rules.saveFailed') });
      return;
    }
    setData(result.data);
    toast.show({ tone: 'success', message: t('sending.rules.saved') });
  }

  const rules = data.rules;
  const { stats } = data;
  return (
    <Card title={t('sending.rules.title')} icon="settings" actions={<StatusChip tone={rules.enabled ? 'success' : 'neutral'}>{rules.enabled ? t('sending.rules.on') : t('sending.rules.off')}</StatusChip>}>
      <p className="settings-note">{t('sending.rules.text')}</p>
      {!data.saved && <p className="muted small">{t('sending.rules.recommended')}</p>}
      {data.changedAt && <p className="muted small">{t('sending.live.changed', { name: data.changedBy ?? '', when: formatDateTime(t, data.changedAt, props.timeZone) })}</p>}
      {data.canChange ? (
        <div className="settings-stack">
          <CheckboxField label={t('sending.rules.enabled')} checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          <TextField label={t('sending.rules.perDay')} help={t('sending.rules.capHint')} inputMode="numeric" dir="ltr" value={perDay} error={errors.perDay} onChange={(event) => setPerDay(event.target.value)} />
          <TextField label={t('sending.rules.perWeek')} help={t('sending.rules.capHint')} inputMode="numeric" dir="ltr" value={perWeek} error={errors.perWeek} onChange={(event) => setPerWeek(event.target.value)} />
          <CheckboxField label={t('sending.rules.quiet')} checked={quietOn} onChange={(event) => setQuietOn(event.target.checked)} />
          {quietOn && (
            <>
              <TextField label={t('sending.rules.quietStart')} help={t('sending.rules.quietHint')} dir="ltr" value={start} error={errors.start} onChange={(event) => setStart(event.target.value)} />
              <TextField label={t('sending.rules.quietEnd')} dir="ltr" value={end} error={errors.end} onChange={(event) => setEnd(event.target.value)} />
            </>
          )}
          <TextField label={t('sending.rules.dedup')} help={t('sending.rules.dedupHint')} inputMode="numeric" dir="ltr" value={dedup} error={errors.dedupHours} onChange={(event) => setDedup(event.target.value)} />
          <div className="settings-actions">
            <Button variant="primary" onClick={() => void save()} loading={busy}>
              {t('sending.rules.save')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <FactList
            facts={[
              { id: 'perDay', label: t('sending.rules.perDay'), value: rules.perDay ?? t('sending.rules.noCap') },
              { id: 'perWeek', label: t('sending.rules.perWeek'), value: rules.perWeek ?? t('sending.rules.noCap') },
              { id: 'quiet', label: t('sending.rules.quiet'), value: rules.quietHours ? `${rules.quietHours.start}–${rules.quietHours.end}` : t('sending.rules.noQuiet'), ltr: true },
              { id: 'dedup', label: t('sending.rules.dedup'), value: rules.dedupHours },
            ]}
          />
          <p className="muted small">{t('sending.rules.limitsOnly')}</p>
        </>
      )}
      <p className="settings-note"><strong>{t('sending.rules.statsTitle', { days: stats.days })}</strong></p>
      <FactList
        facts={[
          { id: 'allow', label: t('sending.rules.allowed'), value: stats.allow },
          { id: 'defer', label: t('sending.rules.deferred'), value: stats.defer },
          { id: 'block', label: t('sending.rules.blocked'), value: stats.block },
          ...stats.byCode.map((entry) => ({ id: entry.code, label: REASON_KEYS[entry.code] ? t(REASON_KEYS[entry.code]!) : entry.code, value: entry.count })),
        ]}
      />
    </Card>
  );
}
