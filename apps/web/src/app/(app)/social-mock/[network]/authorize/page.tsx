import '@/components/social/social.css';
import { MockConsent } from '@/components/social/connect-pages';

export const dynamic = 'force-dynamic';

/**
 * M12-01: the local stand-in for a network's consent screen (no real network is called). The API's
 * mock provider sends the person here; Allow or Deny sends them back to /social/connect/callback.
 */
export default async function MockConsentRoute(props: { params: Promise<{ network: string }>; searchParams: Promise<{ state?: string }> }) {
  const [{ network }, query] = await Promise.all([props.params, props.searchParams]);
  return <MockConsent network={network} state={query.state ?? ''} />;
}
