// Every API response carries a request id in X-Request-ID, and every error body repeats it as
// `requestId`, so an error screen can show "Ref <id>" and support can find the request.
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const REQUEST_ID_HEADER = 'X-Request-ID';

/** 8–64 letters, digits, dots, dashes, underscores or colons; anything else is replaced. */
const VALID_REQUEST_ID = /^[A-Za-z0-9._:-]{8,64}$/;

type RequestWithId = Request & { requestId?: string };

/** The caller's id when it is valid, else a new one. */
export function requestIdFrom(incoming: string | string[] | undefined): string {
  const value = Array.isArray(incoming) ? incoming[0] : incoming;
  return value && VALID_REQUEST_ID.test(value) ? value : randomUUID();
}

/** The request's id, giving it one (and the response header) if it has none yet. */
export function requestIdOf(request: Request, response?: Response): string {
  const withId = request as RequestWithId;
  withId.requestId ??= requestIdFrom(request.headers['x-request-id']);
  if (response && !response.headersSent && !response.getHeader(REQUEST_ID_HEADER)) {
    response.setHeader(REQUEST_ID_HEADER, withId.requestId);
  }
  return withId.requestId;
}

/** Express middleware: gives every request its id and sends it back. Safe to run twice. */
export function requestIdMiddleware(request: Request, response: Response, next: NextFunction) {
  requestIdOf(request, response);
  next();
}
