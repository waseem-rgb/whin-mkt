// M08-02: a page on a brand's own domain. proxy.ts sends every request for a host other than the
// app's own here (with the host it came for); the API serves the domain's home page at "/" and the
// brand's other published pages at "/<slug>", only when the domain is verified.
import { SITE_HOST_HEADER } from '@/lib/site-hosts';
import { servePage } from '@/lib/site-pages';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ path?: string[] }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  const { path } = await context.params;
  const host = request.headers.get(SITE_HOST_HEADER) ?? '';
  const pagePath = `/${(path ?? []).join('/')}`;
  return servePage(request, `/v1/public/sites/by-host?host=${encodeURIComponent(host)}&path=${encodeURIComponent(pagePath)}`);
}
