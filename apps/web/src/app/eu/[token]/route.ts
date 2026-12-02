// M06-04: the one-click unsubscribe address in every email send (List-Unsubscribe, RFC 8058).
// GET (a person clicking) goes to the confirmation page; POST "List-Unsubscribe=One-Click" from the
// mail provider unsubscribes at once.
import { type NextRequest, NextResponse } from 'next/server';
import { SERVER_API_URL } from '@/lib/request-context';

const TOKEN = /^[A-Za-z0-9_-]{1,40}\.[A-Za-z0-9_-]{1,40}\.[A-Za-z0-9_-]{1,60}$/;

export async function GET(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  return NextResponse.redirect(new URL(`/unsubscribe/email/${encodeURIComponent(token)}`, request.url), 303);
}

export async function POST(_request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!TOKEN.test(token)) return new NextResponse(null, { status: 404 });
  try {
    const response = await fetch(`${SERVER_API_URL}/v1/public/email/unsubscribe/${token}`, { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return new NextResponse(null, { status: response.ok ? 200 : response.status === 404 ? 404 : 502 });
  } catch {
    return new NextResponse(null, { status: 502 });
  }
}
