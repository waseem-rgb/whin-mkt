// /api/... on this web app is passed on to the API server (see lib/api-proxy.ts).
import { cookies } from 'next/headers';
import { getI18n } from '@/i18n/server';
import { LOCALE_COOKIE } from '@/i18n/locale-basics';
import { apiLanguage, apiTarget, HOP_HEADERS, proxyProblem, REQUEST_HEADERS } from '@/lib/api-proxy';

type Context = { params: Promise<{ path: string[] }> };

async function forward(request: Request, context: Context): Promise<Response> {
  const { path } = await context.params;
  const url = new URL(request.url);
  const requestId = request.headers.get('x-request-id');
  const { t } = await getI18n();
  const target = apiTarget(path, url.search);
  if (!target) return proxyProblem('not_found', 404, requestId, t('proxy.notFound'));

  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const language = apiLanguage((await cookies()).get(LOCALE_COOKIE)?.value, request.headers.get('accept-language'));
  if (language) headers.set('accept-language', language);
  const visitor = request.headers.get('x-forwarded-for');
  if (visitor) headers.set('x-forwarded-for', visitor);
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''));
  headers.set('x-forwarded-host', url.host);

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
