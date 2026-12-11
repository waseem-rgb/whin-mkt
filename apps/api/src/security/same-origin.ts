// Cross-site request forgery guard (M00-04 security review). A change (POST, PUT, PATCH, DELETE)
// to /v1 or the sign-in endpoints is accepted only when the browser says it comes from the web app
// itself: Origin equal to WEB_ORIGIN, or Sec-Fetch-Site "same-origin" (the web app's /api proxy
// passes both on). /v1 bodies must be JSON: a form post from another site can never be one
// without the browser asking first (CORS), and we never say yes.
import type { NextFunction, Request, Response } from 'express';
import { type ErrorCode, languageFrom, messageIn } from '../errors/messages.js';
import { requestIdOf } from '../errors/request-id.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// Case-insensitive: Express used to route /V1/... like /v1/... (M00 system test R1); the app now
// routes case-sensitively too (app-setup.ts), so both sides refuse the trick.
const GUARDED = /^\/(v1|auth)(\/|$)/i;

/**
 * M00-10: inbound webhooks from WHIN-Finance / WHIN-CRM come from another server, never a
 * browser: they carry an HMAC signature instead (checked by the integrations module). Only POST to
 * exactly this address is exempt; nothing else is.
 */
export const WEBHOOK_ROUTE = '/v1/integrations/:system/webhooks';
/** M06-06: email provider webhooks (SES/SNS, SendGrid, Brevo, Mailgun, generic): same exemption. */
export const EMAIL_WEBHOOK_ROUTE = '/v1/email/webhooks/:configId';
/** M07-09: WhatsApp / SMS provider webhooks (Meta, Twilio, the mock): same exemption. */
export const MESSAGING_WEBHOOK_ROUTE = '/v1/messaging/webhooks/:configId';
/** M08-09: a brand's lead webhook (its own site, Zapier, Make): signed over the raw body, same exemption. */
export const LEAD_WEBHOOK_ROUTE = '/v1/public/lead-sources/:sourceId';
/** M08-06: the ad platforms' lead webhooks (Meta, Google, LinkedIn), signed with each platform's scheme: same exemption. */
export const AD_LEAD_WEBHOOK_ROUTE = '/v1/public/ad-leads/:id';
/** M08-08: the telephony provider's signed missed-call webhook: same exemption. */
export const MISSED_CALL_WEBHOOK_ROUTE = '/v1/public/missed-calls/:id';
/** M08-07: a lead site's signed webhook (enquiries and forwarded notification emails): same exemption. */
export const SITE_LEAD_WEBHOOK_ROUTE = '/v1/public/site-leads/:id';
/** M09-02: another system enrols a contact into a live journey, signed over the raw body: same exemption. */
export const JOURNEY_API_ROUTE = '/v1/public/journeys/:id/enrol';
/** M12-03: a social network's signed webhook (comments, direct messages, mentions; the mock network): same exemption. */
export const SOCIAL_WEBHOOK_ROUTE = '/v1/public/social-webhooks/:accountId';
/** M14-02: the payment gateway's signed webhook (the local mock gateway): same exemption. */
export const PAYMENT_WEBHOOK_ROUTE = '/v1/public/payment-webhooks/mock-gateway/:companyId';
/** M22-01: connector webhooks (Shopify, Stripe, Slack…), signed with each provider's scheme over the raw body: same exemption. */
export const CONNECTOR_WEBHOOK_ROUTE = '/v1/public/connector-webhooks/:connectionId';
const CONNECTOR_WEBHOOK_PATH = /^\/v1\/public\/connector-webhooks\/[0-9a-f-]{36}$/;
/** M21-01: the public Events API (a write key in the header or the body; never a cookie): same exemption, any body type. */
export const CDP_EVENTS_ROUTE = '/v1/public/cdp/:kind';
/** M20-05: the webhooks of RCS, voice and direct-mail providers, signed per set-up: same exemption. */
export const CHANNEL_WEBHOOK_ROUTE = '/v1/channels/webhooks/:providerId';
const CHANNEL_WEBHOOK_PATH = /^\/v1\/channels\/webhooks\/[0-9a-f-]{36}$/;
// M20-04: the SDKs' app push token and "opened" calls use the same key and the same exemption.
// M26: the personalisation calls (a block, an offer, recommendations, a page, a discount) too.
const CDP_EVENTS_PATH = /^\/v1\/public\/cdp\/(events|batch|push-token|push-opened|in-app|in-app-event|block|offer|recommendations|personalise|discount)$/;
/** The largest webhook body accepted; more is 413 payload_too_large. */
export const WEBHOOK_BODY_LIMIT = '256kb';

/** After the webhook's raw-body reader: a body over the limit gets the API's own 413 answer. */
export function webhookBodyTooLarge(error: unknown, request: Request, response: Response, next: NextFunction): void {
  if ((error as { type?: string } | null)?.type === 'entity.too.large') return refuse(request, response, 413, 'payload_too_large');
  next(error);
}
/** M05 system test: an asset upload over the body limit gets 413 with the "file too large" text. */
export function uploadBodyTooLarge(error: unknown, request: Request, response: Response, next: NextFunction): void {
  if ((error as { type?: string } | null)?.type === 'entity.too.large') return refuse(request, response, 413, 'asset_too_large');
  next(error);
}
const ONE_CLICK_PATH = /^\/v1\/public\/unsubscribe\/[A-Za-z0-9_.-]{1,100}$/;
/** M06-04: the per-message one-click link of a sent email (same rule: the signed link is the key). */
const EMAIL_ONE_CLICK_PATH = /^\/v1\/public\/email\/unsubscribe\/[A-Za-z0-9_.-]{1,100}$/;
const WEBHOOK_PATH = /^\/v1\/integrations\/(finance|crm)\/webhooks\/?$/;
const EMAIL_WEBHOOK_PATH = /^\/v1\/email\/webhooks\/[0-9a-f-]{36}$/;
const MESSAGING_WEBHOOK_PATH = /^\/v1\/messaging\/webhooks\/[0-9a-f-]{36}$/;
const LEAD_WEBHOOK_PATH = /^\/v1\/public\/lead-sources\/[0-9a-f-]{36}$/;
const AD_LEAD_WEBHOOK_PATH = /^\/v1\/public\/(ad-leads|missed-calls|site-leads)\/[0-9a-f-]{36}$/;
const JOURNEY_API_PATH = /^\/v1\/public\/journeys\/[0-9a-f-]{36}\/enrol$/;
const SOCIAL_WEBHOOK_PATH = /^\/v1\/public\/social-webhooks\/[0-9a-f-]{36}$/;
const PAYMENT_WEBHOOK_PATH = /^\/v1\/public\/payment-webhooks\/mock-gateway\/[0-9a-f-]{36}$/;
/**
 * M17-04: the MCP endpoint is called by AI assistants with a bearer token (never a cookie), so the
 * token is the only key. A request that does carry an Origin (a browser page) must still come from
 * the web app itself (DNS-rebinding protection the MCP specification asks for).
 */
export const MCP_PATH = /^\/v1\/mcp$/;
/**
 * M22-09: the public API v1 (an API key in the Authorization header; a cookie is never read there).
 * Same rule as MCP: a browser page of another site is refused, and a body must be JSON.
 */
const OPEN_API_PATH = /^\/v1\/open\/(contacts|contacts\/[0-9a-f-]{36}\/events|graphql)$/;

function refuse(request: Request, response: Response, status: number, code: ErrorCode): void {
  const requestId = requestIdOf(request, response);
  const language = languageFrom(request.headers['accept-language']);
  response
    .status(status)
    .setHeader('Content-Language', language)
    .json({ error: { code, message: messageIn(code, language), requestId } });
}

/** True when the request carries a body (a length above 0, or a chunked one). */
function hasBody(request: Request): boolean {
  const length = Number(request.headers['content-length'] ?? 0);
  return length > 0 || request.headers['transfer-encoding'] !== undefined;
}

export function sameOriginGuard(webOrigin: string) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(request.method) || !GUARDED.test(request.path)) return next();
    if (request.method === 'POST' && (WEBHOOK_PATH.test(request.path) || EMAIL_WEBHOOK_PATH.test(request.path) || MESSAGING_WEBHOOK_PATH.test(request.path) || LEAD_WEBHOOK_PATH.test(request.path) || AD_LEAD_WEBHOOK_PATH.test(request.path) || JOURNEY_API_PATH.test(request.path) || SOCIAL_WEBHOOK_PATH.test(request.path) || PAYMENT_WEBHOOK_PATH.test(request.path) || CONNECTOR_WEBHOOK_PATH.test(request.path) || CHANNEL_WEBHOOK_PATH.test(request.path))) return next();
    // M01-08: RFC 8058 one-click unsubscribe comes from the mail provider (no origin; any body). The
    // signed link is the only key and it can only withdraw email consent.
    if (request.method === 'POST' && (ONE_CLICK_PATH.test(request.path) || EMAIL_ONE_CLICK_PATH.test(request.path))) return next();
    if (request.method === 'POST' && CDP_EVENTS_PATH.test(request.path)) return next();
    if ((request.method === 'POST' && MCP_PATH.test(request.path)) || ((request.method === 'POST' || request.method === 'PUT') && OPEN_API_PATH.test(request.path))) {
      if (request.headers.origin !== undefined && request.headers.origin !== webOrigin) return refuse(request, response, 403, 'forbidden');
      if (hasBody(request) && (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase() !== 'application/json') return refuse(request, response, 415, 'unsupported_media_type');
      return next();
    }
    const origin = request.headers.origin;
    const fetchSite = request.headers['sec-fetch-site'];
    const sameOrigin = origin === webOrigin || (origin === undefined && fetchSite === 'same-origin');
    if (!sameOrigin) return refuse(request, response, 403, 'forbidden');
    if (request.path.startsWith('/v1') && hasBody(request)) {
      const type = (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      if (type !== 'application/json') return refuse(request, response, 415, 'unsupported_media_type');
    }
    next();
  };
}
