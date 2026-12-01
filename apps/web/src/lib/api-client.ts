// In the browser: calls to the API through this web app's /api proxy (same origin, the session
// cookie goes along by itself). Errors come back in the API's one format, in the person's language.

export type FieldProblem = { field: string; code: string; message: string };
export type ApiProblem = { status: number; code: string; message: string; fields: FieldProblem[]; requestId?: string };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; problem: ApiProblem };

/** Better Auth's own answers carry { code, message } at the top level; ours { error: { … } }. */
function problemOf(status: number, body: unknown): ApiProblem {
  const error = (body as { error?: Partial<ApiProblem> } | null)?.error;
  if (error && typeof error === 'object') {
    return { status, code: error.code ?? 'internal_error', message: error.message ?? '', fields: error.fields ?? [], requestId: error.requestId };
  }
  const flat = body as { code?: string; message?: string } | null;
  return { status, code: flat?.code ?? (status === 429 ? 'too_many_requests' : 'internal_error'), message: flat?.message ?? '', fields: [] };
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}, fetchFn: typeof fetch = fetch): Promise<ApiResult<T>> {
  try {
    const response = await fetchFn(`/api${path}`, {
      method: init.method ?? 'GET',
      headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
    });
    const text = await response.text();
    const body: unknown = text ? JSON.parse(text) : null;
    if (!response.ok) return { ok: false, problem: problemOf(response.status, body) };
    return { ok: true, data: body as T };
  } catch {
    return { ok: false, problem: { status: 0, code: 'network', message: '', fields: [] } };
  }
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
