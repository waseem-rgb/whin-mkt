import '@/components/social/social.css';
import { ConnectCallback } from '@/components/social/connect-pages';

export const dynamic = 'force-dynamic';

/** M12-01: where the network (our mock) sends the person back with a code or a refusal. */
export default async function CallbackRoute(props: { searchParams: Promise<{ state?: string; code?: string; error?: string; network?: string }> }) {
  const query = await props.searchParams;
  return <ConnectCallback state={query.state ?? ''} code={query.code ?? null} error={query.error ?? null} network={query.network ?? ''} />;
}
