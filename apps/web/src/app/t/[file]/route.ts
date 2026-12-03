// M08-02 / M08-03: /t/frame.js (landing pages and pop-up frames) and /t/<site key>.js (the brand's
// site script with its pop-ups). See lib/site-script.ts.
import { SERVER_API_URL } from '@/lib/request-context';
import { EMPTY_SITE_SCRIPT, FRAME_SCRIPT, type SiteConfig, siteScript } from '@/lib/site-script';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ file: string }> };

function script(body: string, maxAge: number): Response {
  return new Response(body, {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': `public, max-age=${maxAge}`, 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*' },
  });
}

export async function GET(_request: Request, context: Context): Promise<Response> {
  const { file } = await context.params;
  if (file === 'frame.js') return script(FRAME_SCRIPT, 300);
  const key = /^(st_[A-Za-z0-9_-]{16,40})\.js$/.exec(file)?.[1];
  if (!key) return new Response(null, { status: 404 });
  try {
    const answer = await fetch(`${SERVER_API_URL}/v1/public/sites/${encodeURIComponent(key)}/script`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (answer.ok) return script(siteScript((await answer.json()) as SiteConfig), 60);
  } catch {
    // Fall through: an empty script never breaks the page that loads it.
  }
  return script(EMPTY_SITE_SCRIPT, 60);
}
