// M08-03: a pop-up's content (one variant), shown by the site script in a frame on any of the
// brand's sites: its policy lets any site frame it and allows only this site's scripts.
import { SERVER_API_URL } from '@/lib/request-context';
import { pageResponse } from '@/lib/site-hosts';
import { publicNotFound } from '@/lib/site-pages';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string; variant: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  const { id, variant } = await context.params;
  if (/^[0-9a-f-]{36}$/i.test(id) && (variant === 'a' || variant === 'b')) {
    try {
      const answer = await fetch(`${SERVER_API_URL}/v1/public/popups/${encodeURIComponent(id)}/${variant}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (answer.ok) return pageResponse((await answer.json()) as { html: string; csp: string }, { cache: 'public, max-age=60' });
    } catch {
      // Not reachable: "not found".
    }
  }
  return publicNotFound(request);
}
