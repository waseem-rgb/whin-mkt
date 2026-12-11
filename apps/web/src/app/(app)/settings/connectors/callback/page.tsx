import '@/components/connectors/connectors.css';
import { ConnectorCallback } from '@/components/connectors/connector-oauth';

export const dynamic = 'force-dynamic';

/** M22-01: where a provider (or the local mock) sends the person back after signing in. */
export default async function ConnectorCallbackPage(props: { searchParams: Promise<{ state?: string; code?: string; error?: string }> }) {
  const query = await props.searchParams;
  return <ConnectorCallback state={query.state ?? ''} code={query.code ?? ''} denied={!!query.error} />;
}
