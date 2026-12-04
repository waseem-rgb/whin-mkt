import type { Metadata } from 'next';
import { MockPayPage } from '@/components/events/mock-pay-page';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** M14-02: the local mock payment gateway's hosted checkout (never in production). */
export default async function Page(props: { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string }> }) {
  const [{ token }, { lang }] = await Promise.all([props.params, props.searchParams]);
  return <MockPayPage kind="gateway" token={token} lang={lang} />;
}
