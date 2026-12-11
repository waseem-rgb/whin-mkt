// M20-04: Android (Firebase Cloud Messaging HTTP v1) and iOS (Apple Push Notification service)
// requests, built here without any network so they are tested with fixtures:
// - FCM: an OAuth access token from the brand's service account (an RS256-signed JWT exchanged at
//   Google's token address), then POST …/v1/projects/<project>/messages:send;
// - APNs: an ES256 provider token (key id + team id, signed with the .p8 key), then POST
//   /3/device/<token> over HTTP/2 to the sandbox or production host.
// The answers are read into the push outcomes the dispatcher knows (sent, gone, refused, retry).
import { createPrivateKey, createSign, sign as signData } from 'node:crypto';

export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const APNS_HOSTS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' } as const;
export type ApnsEnvironment = keyof typeof APNS_HOSTS;

export type ServiceAccount = { projectId: string; clientEmail: string; privateKey: string; tokenUri: string };
export type AppMessage = { title: string; body: string; url: string | null; tag: string; deliveryId: string };
export type BuiltRequest = { method: 'POST'; url: string; headers: Record<string, string>; body: Buffer };
export type AppOutcome = { ok: true; id: string } | { ok: false; failure: 'subscription_gone' | 'provider_rejected' | 'provider_unreachable' };

/** A device token as the SDK sends it: FCM registration tokens, APNs hex device tokens. */
export const FCM_TOKEN = /^[A-Za-z0-9_:.-]{20,900}$/;
export const APNS_TOKEN = /^[0-9a-fA-F]{64,200}$/;

const b64url = (value: Buffer | string) => Buffer.from(value).toString('base64url');

/** The service-account JSON the Firebase console gives ("Generate new private key"). Null when it is not one. */
export function parseServiceAccount(text: string): ServiceAccount | null {
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    if (json.type !== 'service_account') return null;
    const projectId = json.project_id;
    const clientEmail = json.client_email;
    const privateKey = json.private_key;
    const tokenUri = typeof json.token_uri === 'string' ? json.token_uri : GOOGLE_TOKEN_URL;
    if (typeof projectId !== 'string' || !/^[a-z][a-z0-9-]{4,40}$/.test(projectId)) return null;
    if (typeof clientEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(clientEmail)) return null;
    if (typeof privateKey !== 'string' || !/-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----/.test(privateKey)) return null;
    if (tokenUri !== GOOGLE_TOKEN_URL) return null;
    createPrivateKey(privateKey);
    return { projectId, clientEmail, privateKey, tokenUri };
  } catch {
    return null;
  }
}

/** The signed JWT Google exchanges for an access token (valid one hour). */
export function fcmAssertion(account: ServiceAccount, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: account.clientEmail, scope: FCM_SCOPE, aud: account.tokenUri, iat, exp: iat + 3600 }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${head}.${claims}`);
  return `${head}.${claims}.${b64url(signer.sign(account.privateKey))}`;
}

export function fcmTokenRequest(account: ServiceAccount, now: Date): BuiltRequest {
  const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: fcmAssertion(account, now) }).toString();
  return { method: 'POST', url: account.tokenUri, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: Buffer.from(body) };
}

/** Google's answer to the token exchange: the access token and when it stops working. */
export function fcmTokenAnswer(status: number, text: string, now: Date): { token: string; expiresAt: Date } | null {
  if (status !== 200) return null;
  try {
    const json = JSON.parse(text) as { access_token?: unknown; expires_in?: unknown };
    if (typeof json.access_token !== 'string') return null;
    const seconds = typeof json.expires_in === 'number' ? json.expires_in : 3600;
    return { token: json.access_token, expiresAt: new Date(now.getTime() + Math.max(60, seconds - 60) * 1000) };
  } catch {
    return null;
  }
}

export function fcmSendRequest(projectId: string, accessToken: string, deviceToken: string, message: AppMessage): BuiltRequest {
  const payload = {
    message: {
      token: deviceToken,
      notification: { title: message.title, body: message.body },
      data: { whin_delivery: message.deliveryId, whin_tag: message.tag, ...(message.url ? { url: message.url } : {}) },
      android: { priority: 'high', notification: { tag: message.tag } },
    },
  };
  return {
    method: 'POST',
    url: `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: Buffer.from(JSON.stringify(payload)),
  };
}

/** FCM's answer: 200 { name }; UNREGISTERED (404) means the app was removed; 429 / 5xx: try later. */
export function fcmOutcome(status: number, text: string): AppOutcome {
  let json: { name?: unknown; error?: { status?: unknown; details?: { errorCode?: unknown }[] } } = {};
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON: the status decides
  }
  if (status >= 200 && status < 300 && typeof json.name === 'string') return { ok: true, id: json.name.slice(0, 200) };
  const code = json.error?.details?.find((item) => typeof item.errorCode === 'string')?.errorCode ?? json.error?.status;
  if (status === 404 || code === 'UNREGISTERED') return { ok: false, failure: 'subscription_gone' };
  if (status === 429 || status >= 500 || code === 'UNAVAILABLE' || code === 'INTERNAL' || code === 'QUOTA_EXCEEDED') return { ok: false, failure: 'provider_unreachable' };
  return { ok: false, failure: 'provider_rejected' };
}

/** The APNs provider token (ES256, kid = key id, iss = team id); Apple accepts one for up to an hour. */
export function apnsProviderToken(keyId: string, teamId: string, p8: string, now: Date): string {
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const claims = b64url(JSON.stringify({ iss: teamId, iat: Math.floor(now.getTime() / 1000) }));
  const signature = signData('sha256', Buffer.from(`${head}.${claims}`), { key: createPrivateKey(p8), dsaEncoding: 'ieee-p1363' });
  return `${head}.${claims}.${b64url(signature)}`;
}

export function apnsRequest(input: { environment: ApnsEnvironment; bundleId: string; deviceToken: string; providerToken: string; message: AppMessage }): BuiltRequest {
  const payload = { aps: { alert: { title: input.message.title, body: input.message.body }, sound: 'default', 'thread-id': input.message.tag }, whin_delivery: input.message.deliveryId, ...(input.message.url ? { url: input.message.url } : {}) };
  return {
    method: 'POST',
    url: `${APNS_HOSTS[input.environment]}/3/device/${input.deviceToken.toLowerCase()}`,
    headers: { authorization: `bearer ${input.providerToken}`, 'apns-topic': input.bundleId, 'apns-push-type': 'alert', 'apns-priority': '10', 'content-type': 'application/json' },
    body: Buffer.from(JSON.stringify(payload)),
  };
}

/** APNs' answer: 200 with an apns-id; 410 / BadDeviceToken / Unregistered: the app is gone. */
export function apnsOutcome(status: number, apnsId: string | undefined, text: string): AppOutcome {
  if (status === 200) return { ok: true, id: (apnsId ?? 'apns').slice(0, 200) };
  let reason = '';
  try {
    reason = String((JSON.parse(text) as { reason?: unknown }).reason ?? '');
  } catch {
    // no body
  }
  if (status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered' || reason === 'DeviceTokenNotForTopic') return { ok: false, failure: 'subscription_gone' };
  if (status === 429 || status >= 500 || reason === 'TooManyRequests' || reason === 'ServiceUnavailable') return { ok: false, failure: 'provider_unreachable' };
  return { ok: false, failure: 'provider_rejected' };
}

/** The stored address of an app's push token (push.subscriptions.endpoint). */
export function appEndpoint(platform: 'android' | 'ios', token: string): string {
  return platform === 'android' ? `fcm:${token}` : `apns:${token.toLowerCase()}`;
}

export function tokenOf(endpoint: string): string {
  return endpoint.replace(/^(fcm|apns):/, '');
}

/** Practice mode: a token that starts with "gone" (Android) or eight zeros (iOS) answers "app removed". */
export function practiceGone(endpoint: string): boolean {
  return /^fcm:gone/i.test(endpoint) || /^apns:00000000/.test(endpoint);
}
