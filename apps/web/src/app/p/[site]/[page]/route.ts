// M08-02: a published landing page at its default address, /p/<brand>/<page>. The API keeps the
// HTML of the live version and its Content-Security-Policy; this answers with both. A view is
// counted for real page loads (not HEAD).
import { servePage } from '@/lib/site-pages';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ site: string; page: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  const { site, page } = await context.params;
  return servePage(request, `/v1/public/pages/${encodeURIComponent(site)}/${encodeURIComponent(page)}`);
}
