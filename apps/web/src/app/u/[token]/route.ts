// M01-08: the List-Unsubscribe address. GET (a person clicking) goes to the confirmation page;
// POST "List-Unsubscribe=One-Click" (RFC 8058, sent by the mail provider) unsubscribes at once.
import { type NextRequest, NextResponse } from 'next/server';
import { SERVER_API_URL } from '@/lib/request-context';

const TOKEN = /^[A-Za-z0-9_-]{1,40}\.[A-Za-z0-9_-]{1,40}\.[A-Za-z0-9_-]{1,40}$/;

export async function GET(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  return NextResponse.redirect(new URL(`/unsubscribe/${encodeURIComponent(token)}`, request.url), 303);
}

export async function POST(_request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!TOKEN.test(token)) return new NextResponse(null, { status: 404 });
  try {
    const response = await fetch(`${SERVER_API_URL}/v1/public/unsubscribe/${token}`, { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return new NextResponse(null, { status: response.ok ? 200 : response.status === 404 ? 404 : 502 });
  } catch {
    return new NextResponse(null, { status: 502 });
  }
}
