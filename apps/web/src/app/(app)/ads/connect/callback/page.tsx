import '@/components/ads/ads.css';
import { ConnectCallback } from '@/components/ads/connect-pages';

export const dynamic = 'force-dynamic';

/** M13-01: where the ad platform (our mock) sends the person back with a code or a refusal. */
export default async function AdsCallbackRoute(props: { searchParams: Promise<{ state?: string; code?: string; error?: string }> }) {
  const query = await props.searchParams;
  return <ConnectCallback state={query.state ?? ''} code={query.code ?? null} error={query.error ?? null} />;
}
