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

/**
 * The header the web app's /api proxy sets from the hosting proxy's X-Forwarded-For. Believed only
 * with TRUST_PROXY_CLIENT_IP=on (hosting: the API is reachable through the web app alone), and
 * only from a connection on this machine or a private network (the web app).
 */
export const VISITOR_IP_HEADER = 'x-whin-visitor-ip';

function privateConnection(address: string | null): boolean {
  if (!address) return false;
  return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address) || address === '::1' || /^f[cd][0-9a-f]{2}:/i.test(address);
}

/** The visitor's address: the connection's, or (trusted proxy) the one the web app passes on. */
export function clientIpMiddlewareFor(trustProxy: boolean) {
  return (request: Request, _response: Response, next: NextFunction) => {
    const connection = connectionAddress(request);
    const passed = request.headers[VISITOR_IP_HEADER];
    const visitor = trustProxy && privateConnection(connection) && typeof passed === 'string' && isIP(passed.trim()) ? passed.trim() : null;
    delete request.headers[VISITOR_IP_HEADER];
    const address = visitor ?? connection;
    if (address) request.headers[CLIENT_IP_HEADER] = address;
    else delete request.headers[CLIENT_IP_HEADER];
    next();
  };
}

export const clientIpMiddleware = clientIpMiddlewareFor(false);
