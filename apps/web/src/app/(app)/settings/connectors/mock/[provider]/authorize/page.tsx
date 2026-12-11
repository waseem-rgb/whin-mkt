import '@/components/connectors/connectors.css';
import { MockConnectorConsent } from '@/components/connectors/connector-oauth';

export const dynamic = 'force-dynamic';

/**
 * M22-01: the local stand-in for a connector's OAuth consent screen (no provider is called). Allow
 * sends the person to /settings/connectors/callback with a signed code, like a real provider.
 */
export default async function MockConsentPage(props: { params: Promise<{ provider: string }>; searchParams: Promise<{ state?: string }> }) {
  const [{ provider }, query] = await Promise.all([props.params, props.searchParams]);
  return <MockConnectorConsent provider={provider} state={query.state ?? ''} />;
}
