// Server only: who the current page request is for, read once per request (cache()).
import { headers } from 'next/headers';
import { cache } from 'react';
import { fetchSession, PATH_HEADER } from './session';

export const SERVER_API_URL = (process.env.API_URL ?? 'http://127.0.0.1:4200').replace(/\/+$/, '');

/**
 * Headers that let a server-side API call act as the visitor: their Cookie header exactly as the
 * browser sent it (rebuilding it would change the signed session value).
 */
export const forwardedHeaders = cache(async (): Promise<Record<string, string>> => {
  const cookie = (await headers()).get('cookie');
  return cookie ? { cookie } : {};
});

/** Who is signed in, their companies and the open one. */
export const loadSession = cache(async () => fetchSession(SERVER_API_URL, await forwardedHeaders()));

export const currentPath = cache(async () => (await headers()).get(PATH_HEADER) ?? '/');

/**
 * M08 fix round 1 (CW-7): the proxy marks every page request it sees. A request it never sees
 * (its matcher leaves out /_next/, /api/ and the icons) that still reaches a page is a missing
 * file such as /_next/static/<missing>: it gets a plain 404, never the sign-in redirect.
 */
export const seenByProxy = cache(async () => (await headers()).has(PATH_HEADER));

/** A GET to the API as the visitor (server components). Null when it fails or is not allowed. */
export async function serverGet<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(`${SERVER_API_URL}${path}`, {
      headers: await forwardedHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    return response.ok ? ((await response.json()) as T) : null;
  } catch {
    return null;
  }
}
