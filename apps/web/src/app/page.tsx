import { PageHeader } from '@whinora/whin-ui';
import { readHealth, SystemStatus } from '@/components/system-status';

export const dynamic = 'force-dynamic';

// M00-02 skeleton home: proves the web app, the WHIN design kit, the API and the database work
// together. The real Home (hero + Top apps) replaces it in M00-03.
export default async function HomePage() {
  const health = await readHealth();
  return (
    <main className="mkt-skeleton">
      <PageHeader title="WHIN-MKT" subtitle="Marketing from budget to ROI — project skeleton" />
      <SystemStatus api={health.api} database={health.database} />
    </main>
  );
}
