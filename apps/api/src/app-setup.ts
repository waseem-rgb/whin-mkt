import type { INestApplication } from '@nestjs/common';
import type { Express } from 'express';
import { requestIdMiddleware } from './errors/request-id.js';

/**
 * Shared set-up for the real server and the tests: request ids first (so every answer has one),
 * no "X-Powered-By" header. All routes live under /v1 except /health.
 * No CORS: browsers reach the API only through the web app's /api proxy (same origin).
 */
export function setUpApp(app: INestApplication): INestApplication {
  const express = app.getHttpAdapter().getInstance() as Express;
  express.disable('x-powered-by');
  express.use(requestIdMiddleware);
  app.setGlobalPrefix('v1', { exclude: ['health', 'health/{*path}'] });
  app.enableShutdownHooks();
  return app;
}
