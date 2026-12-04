import '../../(app)/events/events.css';
import '../checkin.css';
import type { Metadata, Viewport } from 'next';
import { notFound, redirect } from 'next/navigation';
import { CheckInApp } from '@/components/events/checkin-app';
import { COMPANY_META } from '@/lib/api-client';
import { can } from '@/lib/permissions';
import { currentPath, loadSession } from '@/lib/request-context';

export const dynamic = 'force-dynamic';

export async function generateMetadata(props: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await props.params;
  return { robots: { index: false, follow: false }, manifest: `/checkin/${encodeURIComponent(id)}/manifest.webmanifest` };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0b5fcc' };

/**
 * The check-in app (M14-03): a full-screen page for event staff on a phone, outside the app shell.
 * It works without a connection (service worker, IndexedDB roster and scan queue) and sends the
 * scans when back online. The event, the roster and the staff check come from the API.
 */
export default async function CheckInPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const result = await loadSession();
  if (result.status === 'signed-out') redirect(`/sign-in?next=${encodeURIComponent(await currentPath())}`);
  // Unreachable API: the app still opens from what this device kept (offline).
  const session = result.status === 'signed-in' ? result.session : null;
  if (session && !can(session, 'events:checkin')) notFound();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  return (
    <>
      <meta name={COMPANY_META} content={session?.company?.id ?? ''} />
      <CheckInApp eventId={id.toLowerCase()} />
    </>
  );
}
