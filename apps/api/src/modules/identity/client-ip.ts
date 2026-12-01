// The visitor's address for sign-in attempt limits (KNOWN_GAPS, from the M00-02 review). It is
// taken from the connection only: an X-Forwarded-For or our own header sent by the caller is never
// believed, so nobody can pick an address to dodge a limit. Behind the web app's /api proxy the
// connection is the web app itself, so per-address limits act as one shared ceiling; the
// per-email and per-code limits protect each account. A trusted reverse proxy that passes the real
// address is part of the hosting phase (docs/KNOWN_GAPS.md).
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

/** The header the API sets on every request (overwriting anything the caller sent). */
export const CLIENT_IP_HEADER = 'x-whin-client-ip';

export function connectionAddress(request: Pick<Request, 'socket'>): string | null {
  const text = (request.socket?.remoteAddress ?? '').replace(/^::ffff:/i, '');
  return isIP(text) ? text : null;
}

export function clientIpMiddleware(request: Request, _response: Response, next: NextFunction) {
  const address = connectionAddress(request);
  if (address) request.headers[CLIENT_IP_HEADER] = address;
  else delete request.headers[CLIENT_IP_HEADER];
  next();
}
