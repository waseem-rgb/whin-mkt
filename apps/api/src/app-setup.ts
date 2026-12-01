import type { INestApplication } from '@nestjs/common';
import { toNodeHandler } from 'better-auth/node';
import type { Express } from 'express';
import { requestIdMiddleware } from './errors/request-id.js';
import { AUTH, type Auth, AUTH_BASE_PATH } from './modules/identity/auth.js';
import { clientIpMiddleware } from './modules/identity/client-ip.js';

/**
 * Shared set-up for the real server and the tests: request ids first (so every answer has one),
 * no "X-Powered-By" header. All routes live under /v1 except /health.
 * No CORS: browsers reach the API only through the web app's /api proxy (same origin).
 */
export function setUpApp(app: INestApplication): INestApplication {
  const express = app.getHttpAdapter().getInstance() as Express;
  express.disable('x-powered-by');
  express.use(requestIdMiddleware);
  // M00-04: the visitor's address comes from the connection only, never from a header they sent.
  express.use(clientIpMiddleware);
  // The sign-in endpoints (Better Auth) at /auth/... (the browser calls /api/auth/... on the web app).
  const auth = optional<Auth>(app, AUTH);
  if (auth) express.all(`${AUTH_BASE_PATH}/{*path}`, toNodeHandler(auth));
  app.setGlobalPrefix('v1', { exclude: ['health', 'health/{*path}'] });
  app.enableShutdownHooks();
  return app;
}

/** A provider the app may not have (small test apps without the identity module). */
function optional<T>(app: INestApplication, token: symbol): T | null {
  try {
    return app.get<T>(token, { strict: false });
  } catch {
    return null;
  }
}
