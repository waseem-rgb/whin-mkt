import '@/components/ads/ads.css';
import { AccountPicker } from '@/components/ads/connect-pages';
import type { Grant } from '@/lib/ads';
import { serverGet } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** M13-01: the account picker after the platform's consent (the login's ad accounts; used once). */
export default async function AdsPickRoute(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const grant = UUID.test(id) ? await serverGet<Grant>(`/v1/ads/grants/${id}`) : null;
  return <AccountPicker grant={grant} />;
}
