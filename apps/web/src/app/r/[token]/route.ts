// M06-05: the tracked-link address in every email send. The API records the click and answers the
// address recorded for that link of that send (https only); anything else goes to a "link not
// valid" page. The reader never sees WHIN-MKT: a plain redirect, no referrer.
import { type NextRequest, NextResponse } from 'next/server';
import { SERVER_API_URL } from '@/lib/request-context';

const TOKEN = /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{1,40}$/;

export async function GET(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  const invalid = () => NextResponse.redirect(new URL('/link-invalid', request.url), 303);
  if (!TOKEN.test(token)) return invalid();
  try {
    const response = await fetch(`${SERVER_API_URL}/v1/public/email/click/${token}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) return invalid();
    const { url } = (await response.json()) as { url?: unknown };
    if (typeof url !== 'string' || !url.startsWith('https://')) return invalid();
    const answer = NextResponse.redirect(url, 302);
    answer.headers.set('Referrer-Policy', 'no-referrer');
    answer.headers.set('Cache-Control', 'no-store');
    return answer;
  } catch {
    return invalid();
  }
}
