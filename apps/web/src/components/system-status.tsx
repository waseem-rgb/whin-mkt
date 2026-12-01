import { Card, StatusChip } from '@whinora/whin-ui';

export type PartStatus = 'ok' | 'failed';

/** Text for the skeleton page. Moves into the translation files with M00-06 (t()). */
const TEXT = {
  title: 'System status',
  web: 'Web app',
  api: 'API',
  database: 'Database',
  ok: 'Running',
  failed: 'Failed',
} as const;

/** One row per part of the app, each with a handbook status chip (word + icon, never colour alone). */
export function SystemStatus(props: { api: PartStatus; database: PartStatus }) {
  const rows: { key: string; label: string; status: PartStatus }[] = [
    { key: 'web', label: TEXT.web, status: 'ok' },
    { key: 'api', label: TEXT.api, status: props.api },
    { key: 'database', label: TEXT.database, status: props.database },
  ];
  return (
    <Card title={TEXT.title} icon="info">
      <ul className="mkt-status-list">
        {rows.map((row) => (
          <li key={row.key} data-part={row.key}>
            <span>{row.label}</span>
            <StatusChip tone={row.status === 'ok' ? 'success' : 'error'}>{TEXT[row.status]}</StatusChip>
          </li>
        ))}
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
