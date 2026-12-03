// M11-03: a short link (/l/<code>). The API counts the click (bots are not counted) and answers the
// link's full address with its UTM tags; only http(s) addresses are followed, anything else (or a
// link that is archived, expired or unknown) goes to the "link not valid" page. No referrer is
// passed on (next.config.ts leaves /l/ out of its own Referrer-Policy) and nothing is cached, so every
// click is counted; a HEAD request is answered the same but not counted.
import { type NextRequest, NextResponse } from 'next/server';
import { SERVER_API_URL } from '@/lib/request-context';

const CODE = /^[A-Za-z0-9]{7}$/;

async function follow(request: NextRequest, context: { params: Promise<{ code: string }> }, count: boolean) {
  const { code } = await context.params;
  const invalid = () => NextResponse.redirect(new URL('/link-invalid', request.url), 303);
  if (!CODE.test(code)) return invalid();
  const headers: Record<string, string> = {};
  const agent = request.headers.get('user-agent');
  const referer = request.headers.get('referer');
  if (agent) headers['user-agent'] = agent.slice(0, 400);
  if (referer) headers.referer = referer.slice(0, 400);
  try {
    const response = await fetch(`${SERVER_API_URL}/v1/public/links/${code}${count ? '' : '?count=0'}`, { cache: 'no-store', headers, signal: AbortSignal.timeout(5000) });
    if (!response.ok) return invalid();
    const { url } = (await response.json()) as { url?: unknown };
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return invalid();
    const answer = NextResponse.redirect(url, 302);
    answer.headers.set('Referrer-Policy', 'no-referrer');
    answer.headers.set('Cache-Control', 'no-store');
    return answer;
  } catch {
    return invalid();
  }
}

/** A click: counted. */
export function GET(request: NextRequest, context: { params: Promise<{ code: string }> }) {
  return follow(request, context, true);
}

/** Only a look (link checkers, previews): the same answer, not counted (M11 system test CW9). */
export function HEAD(request: NextRequest, context: { params: Promise<{ code: string }> }) {
  return follow(request, context, false);
}
