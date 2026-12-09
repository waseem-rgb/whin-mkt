// Who is making the current request, and from where (M00-09, as in WHIN-Finance): written into
// every audit entry without passing it through every call.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { requestIdOf } from '../../errors/request-id.js';
import { CLIENT_IP_HEADER } from '../identity/client-ip.js';

export type RequestPerson = { id: string; name: string };

export type RequestContext = {
  /** The signed-in person; null before the session is checked and for the system itself. */
  person: RequestPerson | null;
  requestId: string | null;
  clientAddress: string | null;
  /** Used by the sign-in hooks to carry a person from the "before" to the "after" step. */
  signingIn?: RequestPerson | null;
  /**
   * Hosted test site: a @Public() endpoint (landing pages, forms, tracking, webhooks, MCP…). Its
   * company transactions refuse (404) a company the platform team disabled or deleted (database.ts).
   */
  publicRoute?: boolean;
  /** Per request: companies already checked (true = active). */
  activeCompanies?: Map<string, boolean>;
};

const storage = new AsyncLocalStorage<RequestContext>();

/** The context of the request being handled, or "the system" outside any request. */
export function currentRequestContext(): RequestContext {
  return storage.getStore() ?? { person: null, requestId: null, clientAddress: null };
}

/** Called by the session guard once it knows who is signed in. */
export function setRequestPerson(person: RequestPerson): void {
  const store = storage.getStore();
  if (store) store.person = person;
}

/** Called by the session guard for a @Public() endpoint. */
export function markPublicRoute(): void {
  const store = storage.getStore();
  if (store) store.publicRoute = true;
}

/**
 * Express middleware: every request runs with its own context. The address is the one the API
 * worked out from the connection (client-ip.ts), never a header the caller sent.
 */
export function requestContextMiddleware(request: Request, response: Response, next: NextFunction) {
  const address = request.headers[CLIENT_IP_HEADER];
  storage.run(
    {
      person: null,
      requestId: requestIdOf(request, response),
      clientAddress: typeof address === 'string' ? address.slice(0, 100) : null,
    },
    next,
  );
}

/** Runs work outside a request (a job, a test) with a given context. */
export function runWithRequestContext<T>(context: RequestContext, work: () => Promise<T>): Promise<T> {
  return storage.run({ ...context }, work);
}
