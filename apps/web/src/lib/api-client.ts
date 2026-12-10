// In the browser: calls to the API through this web app's /api proxy (same origin, the session
// cookie goes along by itself). Errors come back in the API's one format, in the person's language.

export type FieldProblem = { field: string; code: string; message: string };
export type ApiProblem = { status: number; code: string; message: string; fields: FieldProblem[]; requestId?: string; details?: Record<string, unknown> };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; problem: ApiProblem };

/** Better Auth's own answers carry { code, message } at the top level; ours { error: { … } }. */
function problemOf(status: number, body: unknown): ApiProblem {
  const error = (body as { error?: Partial<ApiProblem> } | null)?.error;
  if (error && typeof error === 'object') {
    return { status, code: error.code ?? 'internal_error', message: error.message ?? '', fields: error.fields ?? [], requestId: error.requestId, details: error.details };
  }
  const flat = body as { code?: string; message?: string } | null;
  return { status, code: flat?.code ?? (status === 429 ? 'too_many_requests' : 'internal_error'), message: flat?.message ?? '', fields: [] };
}

/** R1 CW-1: the page names the company it was loaded for in this meta tag (the app layout writes it). */
export const COMPANY_META = 'whinmkt-company';
export const COMPANY_HEADER = 'X-Company-Id';
/** How long the "another company" message stays before the page reloads. */
export const RELOAD_AFTER_MS = 2500;

function pageCompany(): string | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector(`meta[name="${COMPANY_META}"]`)?.getAttribute('content') || null;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}, fetchFn: typeof fetch = fetch): Promise<ApiResult<T>> {
  try {
    const headers: Record<string, string> = {};
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    // R1 CW-1: every call names the company this page was loaded for; the API refuses a change
    // when another tab has switched company since (409 company_changed).
    const company = pageCompany();
    if (company) headers[COMPANY_HEADER] = company;
    const response = await fetchFn(`/api${path}`, {
      method: init.method ?? 'GET',
      headers: Object.keys(headers).length ? headers : undefined,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
    });
    const text = await response.text();
    const body: unknown = text ? JSON.parse(text) : null;
    if (!response.ok) {
      const problem = problemOf(response.status, body);
      // The page shows the API's message (in the person's language), then reloads with the
      // company that is open now (or, after leaving a company, the company choice).
      if (problem.code === 'company_changed' || problem.code === 'company_left') reloadSoon();
      return { ok: false, problem };
    }
    return { ok: true, data: body as T };
  } catch {
    return { ok: false, problem: { status: 0, code: 'network', message: '', fields: [] } };
  }
}

function reloadSoon(): void {
  if (typeof window === 'undefined') return;
  window.setTimeout(() => window.location.reload(), RELOAD_AFTER_MS);
}

/** Field problems as { field: message }, for showing each under its field. */
export function fieldErrors(problem: ApiProblem | null): Record<string, string> {
  return Object.fromEntries((problem?.fields ?? []).map((field) => [field.field, field.message]));
}

export type Preferences = { language?: string; theme?: string; favourites?: string[] | null };

/** Saves the person's language, theme or Favourites (PUT /v1/me/preferences). */
export function savePreferences(preferences: Preferences, fetchFn?: typeof fetch) {
  return api<Required<Preferences>>('/v1/me/preferences', { method: 'PUT', body: preferences }, fetchFn);
}

/** The error message with each field's own message (once each), for a toast that has no form to mark. */
export function problemSummary(problem: ApiProblem): string {
  const extra = [...new Set(problem.fields.map((field) => field.message).filter(Boolean))];
  return [problem.message, ...extra].filter(Boolean).join(' ');
}
