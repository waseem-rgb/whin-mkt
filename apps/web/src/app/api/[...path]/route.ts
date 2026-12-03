// /api/... on this web app is passed on to the API server (see lib/api-proxy.ts).
import { cookies } from 'next/headers';
import { getDeviceI18n } from '@/i18n/server';
import { LOCALE_COOKIE } from '@/i18n/locale-basics';
import { apiTarget, forwardHeaders, HOP_HEADERS, proxyProblem } from '@/lib/api-proxy';
import { customHostApiAllowed, isAppHost } from '@/lib/site-hosts';

type Context = { params: Promise<{ path: string[] }> };

async function forward(request: Request, context: Context): Promise<Response> {
  const { path } = await context.params;
  const url = new URL(request.url);
  const requestId = request.headers.get('x-request-id');
  const { t } = await getDeviceI18n();
  const target = apiTarget(path, url.search);
  if (!target) return proxyProblem('not_found', 404, requestId, t('proxy.notFound'));
  // M08-02: on a brand's own domain only the public API (forms, pictures, site script) is reachable.
  if (!isAppHost(request.headers.get('host')) && !customHostApiAllowed(path)) return proxyProblem('not_found', 404, requestId, t('proxy.notFound'));

  const headers = forwardHeaders(request.headers, (await cookies()).get(LOCALE_COOKIE)?.value, url);

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer(),
      redirect: 'manual',
      cache: 'no-store',
    });
  } catch {
    return proxyProblem('internal_error', 502, requestId, t('proxy.internalError'));
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, name) => {
    if (name !== 'set-cookie' && !HOP_HEADERS.includes(name)) responseHeaders.set(name, value);
  });
  for (const cookie of upstream.headers.getSetCookie()) responseHeaders.append('set-cookie', cookie);
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;
export const PATCH = forward;
export const DELETE = forward;
export const dynamic = 'force-dynamic';
