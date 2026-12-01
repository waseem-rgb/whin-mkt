import { Amount, Card, StatusChip } from '@whinora/whin-ui';
import { amountDigits } from '@/i18n/format';
import type { Translate } from '@/i18n/translate';

export type PartStatus = 'ok' | 'failed';

/** One row per part of the app, each with a handbook status chip (word + icon, never colour alone). */
export function SystemStatus(props: { t: Translate; api: PartStatus; database: PartStatus }) {
  const { t } = props;
  const rows: { key: string; label: string; status: PartStatus }[] = [
    { key: 'web', label: t('system.web'), status: 'ok' },
    { key: 'api', label: t('system.api'), status: props.api },
    { key: 'database', label: t('system.database'), status: props.database },
  ];
  return (
    <Card title={t('system.title')} icon="info">
      <ul className="mkt-status-list">
        {rows.map((row) => (
          <li key={row.key} data-part={row.key}>
            <span>{row.label}</span>
            <StatusChip tone={row.status === 'ok' ? 'success' : 'error'}>
              {row.status === 'ok' ? t('status.running') : t('status.failed')}
            </StatusChip>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** M00-06: the same amount as an Indian and a UAE company writes it (lakh grouping vs thousands). */
export function SampleFigures(props: { t: Translate }) {
  const { t } = props;
  return (
    <Card title={t('system.sampleFigures')} icon="info">
      <ul className="mkt-status-list">
        <li data-sample="IN">
          <span>{t('system.sampleIndia')}</span>
          <Amount value={amountDigits('1234567.5', 'INR', 'IN')} currency="INR" />
        </li>
        <li data-sample="AE">
          <span>{t('system.sampleUae')}</span>
          <Amount value={amountDigits('1234567.5', 'AED', 'AE')} currency="AED" />
        </li>
      </ul>
    </Card>
  );
}

/** Reads the API's health check; any failure counts as "Failed", never as an exception. */
export async function readHealth(
  apiUrl = process.env.API_URL ?? 'http://127.0.0.1:4200',
  fetchImpl: typeof fetch = fetch,
): Promise<{ api: PartStatus; database: PartStatus }> {
  try {
    const response = await fetchImpl(`${apiUrl.replace(/\/+$/, '')}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    const body = (await response.json().catch(() => ({}))) as { status?: string; failing?: string[] };
    if (response.ok && body.status === 'ok') return { api: 'ok', database: 'ok' };
    // 503 "not ready": the API runs but names what fails. Anything else: the API itself is not well.
    if (response.status === 503 && body.status === 'not_ready') {
      return { api: 'ok', database: body.failing?.includes('database') ? 'failed' : 'ok' };
    }
    return { api: 'failed', database: 'failed' };
  } catch {
    return { api: 'failed', database: 'failed' };
  }
}
