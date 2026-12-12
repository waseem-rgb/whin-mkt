import type { INestApplication } from '@nestjs/common';
import { toNodeHandler } from 'better-auth/node';
import express, { type Express } from 'express';
import { APP_CONFIG } from './config.module.js';
import type { AppConfig } from './config.js';
import { sameOriginGuard } from './security/same-origin.js';
import { requestIdMiddleware } from './errors/request-id.js';
import { AUTH, type Auth, AUTH_BASE_PATH } from './modules/identity/auth.js';
import { clientIpMiddlewareFor } from './modules/identity/client-ip.js';
import { AD_LEAD_WEBHOOK_ROUTE, CDP_EVENTS_ROUTE, CHANNEL_WEBHOOK_ROUTE, CONNECTOR_WEBHOOK_ROUTE, EMAIL_WEBHOOK_ROUTE, JOURNEY_API_ROUTE, LEAD_WEBHOOK_ROUTE, MISSED_CALL_WEBHOOK_ROUTE, MESSAGING_WEBHOOK_ROUTE, PAYMENT_WEBHOOK_ROUTE, SITE_LEAD_WEBHOOK_ROUTE, SOCIAL_WEBHOOK_ROUTE, uploadBodyTooLarge, WEBHOOK_BODY_LIMIT, WEBHOOK_ROUTE, webhookBodyTooLarge } from './security/same-origin.js';
import { requestContextMiddleware } from './modules/audit/request-context.js';
import { CDP_BODY_LIMIT } from './modules/cdp/cdp-rules.js';

/**
 * Shared set-up for the real server and the tests: request ids first (so every answer has one),
 * no "X-Powered-By" header. All routes live under /v1 except /health.
 * No CORS: browsers reach the API only through the web app's /api proxy (same origin).
 */
export function setUpApp(app: INestApplication): INestApplication {
  const server = app.getHttpAdapter().getInstance() as Express;
  server.disable('x-powered-by');
  // M00 system test R1: /V1/... must not reach the /v1 handlers past the same-origin guard.
  server.set('case sensitive routing', true);
  server.use(requestIdMiddleware);
  // R1 CW-2: API answers carry people's data; no browser or shared cache keeps them. (A handler
  // may still set its own, e.g. the CSV export.)
  server.use((request, response, next) => {
    if (/^\/v1(\/|$)/i.test(request.path)) response.setHeader('Cache-Control', 'no-store');
    next();
  });
  // M00-04: the visitor's address comes from the connection only, never from a header they sent
  // (hosting: TRUST_PROXY_CLIENT_IP=on believes the web app's own header, client-ip.ts).
  const config = optional<AppConfig>(app, APP_CONFIG);
  server.use(clientIpMiddlewareFor(config?.trustProxyClientIp ?? false, config?.internalProxySecret ?? ''));
  // M00-04 security review: changes come only from the web app itself, and /v1 bodies are JSON.
  if (config) server.use(sameOriginGuard(config.webOrigin));
  // The sign-in endpoints (Better Auth) at /auth/... (the browser calls /api/auth/... on the web app).
  // Before the JSON parser: the library reads the body itself.
  const auth = optional<Auth>(app, AUTH);
  // M00-09: each request runs with its own audit context (request id, address, who), set up
  // right before its handler so nothing between loses it.
  if (auth) server.all(`${AUTH_BASE_PATH}/{*path}`, requestContextMiddleware, toNodeHandler(auth));
  // M00-10: inbound webhooks are signed over their exact bytes, so their body is kept raw.
  server.post(WEBHOOK_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  // M06-06: email provider webhooks are signed over their exact bytes too.
  server.post(EMAIL_WEBHOOK_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  // M07-09: WhatsApp / SMS provider webhooks too (Twilio signs form bodies, Meta JSON).
  server.post(MESSAGING_WEBHOOK_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  server.post(CHANNEL_WEBHOOK_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  // M08-09: lead webhooks (a brand's site, Zapier, Make) are signed over their exact bytes too.
  server.post(LEAD_WEBHOOK_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  // M08-06 / M08-08: ad platform lead webhooks and missed-call webhooks, signed over their exact bytes.
  server.post(AD_LEAD_WEBHOOK_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  server.post(MISSED_CALL_WEBHOOK_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  server.post(SITE_LEAD_WEBHOOK_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  // M12-03: social networks' webhooks (comments, direct messages, mentions), signed over their exact bytes.
  server.post(SOCIAL_WEBHOOK_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  // M14-02: the payment gateway's webhook (the local mock gateway), signed over its exact bytes.
  server.post(PAYMENT_WEBHOOK_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  // M22-01: connector webhooks, signed with each provider's scheme over the exact bytes.
  server.post(CONNECTOR_WEBHOOK_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  // M09-02: signed API enrolment into a journey.
  server.post(JOURNEY_API_ROUTE, express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT }), webhookBodyTooLarge);
  // M21-01: the Events API reads its body as text (JSON, or JSON sent as text/plain by a browser beacon).
  server.post(CDP_EVENTS_ROUTE, express.text({ type: () => true, limit: CDP_BODY_LIMIT }), webhookBodyTooLarge);
  // M08-09: a lead CSV upload arrives as base64 JSON.
  server.post('/v1/leads/import', express.json({ limit: '15mb' }));
  server.post('/v1/leads/import/preview', express.json({ limit: '15mb' }));
  // M01-02: an import's file arrives as base64 JSON (a 10 MB file is about 13.4 MB as text).
  server.post('/v1/contacts/imports', express.json({ limit: '15mb' }));
  // M03-04: spend imports and receipts (≤ 5 MB, sent as base64).
  server.post('/v1/spend/imports', express.json({ limit: '15mb' }));
  server.post('/v1/spend/receipts', express.json({ limit: '8mb' }));
  // M05-02: asset uploads (≤ 15 MB, sent as base64).
  server.post('/v1/assets', express.json({ limit: '21mb' }), uploadBodyTooLarge);
  // M28-06: offline sales as CSV text (the service allows 2 MB of CSV).
  server.post('/v1/attribution/offline/uploads', express.json({ limit: '3mb' }));
  // Only JSON bodies (the app is created with bodyParser: false, so no form or text parsers).
  server.use(express.json({ limit: '1mb' }));
  server.use(requestContextMiddleware);
  app.setGlobalPrefix('v1', { exclude: ['health', 'health/{*path}'] });
  app.enableShutdownHooks();
  return app;
}

/** A provider the app may not have (small test apps without the identity module). */
function optional<T>(app: INestApplication, token: symbol | string): T | null {
  try {
    return app.get<T>(token, { strict: false });
  } catch {
    return null;
  }
}
