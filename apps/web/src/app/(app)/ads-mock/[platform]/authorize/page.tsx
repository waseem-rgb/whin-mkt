import '@/components/ads/ads.css';
import { MockConsent } from '@/components/ads/connect-pages';

export const dynamic = 'force-dynamic';

/**
 * M13-01: the local stand-in for an ad platform's consent screen (no real platform is called). The
 * API's mock provider sends the person here; Allow or Deny sends them back to /ads/connect/callback.
 */
export default async function AdsMockConsentRoute(props: { params: Promise<{ platform: string }>; searchParams: Promise<{ state?: string }> }) {
  const [{ platform }, query] = await Promise.all([props.params, props.searchParams]);
  return <MockConsent platform={platform} state={query.state ?? ''} />;
}
