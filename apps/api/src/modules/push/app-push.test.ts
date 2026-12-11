// M20-04: FCM HTTP v1 and APNs requests and answers, with recorded answers and no network.
import { createPublicKey, createVerify, generateKeyPairSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apnsOutcome, apnsProviderToken, apnsRequest, appEndpoint, fcmOutcome, fcmSendRequest, fcmTokenAnswer, fcmTokenRequest, parseServiceAccount, practiceGone } from './app-push.js';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const account = JSON.stringify({ type: 'service_account', project_id: 'lotus-home-app', private_key_id: 'abc', private_key: rsa.privateKey, client_email: 'whin-push@lotus-home-app.iam.gserviceaccount.com', token_uri: 'https://oauth2.googleapis.com/token' });
const message = { title: 'Diwali sale', body: '20% off today', url: 'https://lotus.example/r/x', tag: 'send-1', deliveryId: '6f9e1c6a-2d0e-4c55-9d43-0d6a3b1f7a10' };
const now = new Date('2026-12-11T10:00:00Z');

describe('M20-04 app push requests', () => {
  it('reads a Firebase service account and refuses anything else', () => {
    expect(parseServiceAccount(account)).toMatchObject({ projectId: 'lotus-home-app', clientEmail: 'whin-push@lotus-home-app.iam.gserviceaccount.com' });
    expect(parseServiceAccount('{"type":"authorized_user"}')).toBeNull();
    expect(parseServiceAccount('not json')).toBeNull();
    expect(parseServiceAccount(account.replace('https://oauth2.googleapis.com/token', 'https://evil.example/token'))).toBeNull();
  });

  it('FCM: an RS256 assertion for the messaging scope, exchanged for an access token, then messages:send', () => {
    const sa = parseServiceAccount(account)!;
    const request = fcmTokenRequest(sa, now);
    expect(request.url).toBe('https://oauth2.googleapis.com/token');
    const assertion = new URLSearchParams(request.body.toString()).get('assertion')!;
    const [head, claims, signature] = assertion.split('.');
    expect(JSON.parse(Buffer.from(head!, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toMatchObject({ iss: sa.clientEmail, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', exp: 1796983200 + 3600 });
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${head}.${claims}`);
    expect(verifier.verify(rsa.publicKey, Buffer.from(signature!, 'base64url'))).toBe(true);
    const answers = fixture('fcm-answers.json');
    const token = fcmTokenAnswer(answers.token.status, answers.token.body, now)!;
    expect(token.token).toBe('ya29.c.practice-token');
    expect(fcmTokenAnswer(401, '{}', now)).toBeNull();
    const send = fcmSendRequest(sa.projectId, token.token, 'dQw4w9WgXcQ:APA91bHpractice', message);
    expect(send.url).toBe('https://fcm.googleapis.com/v1/projects/lotus-home-app/messages:send');
    expect(send.headers.Authorization).toBe('Bearer ya29.c.practice-token');
    expect(JSON.parse(send.body.toString())).toMatchObject({ message: { token: 'dQw4w9WgXcQ:APA91bHpractice', notification: { title: 'Diwali sale' }, data: { whin_delivery: message.deliveryId, url: message.url } } });
  });

  it('FCM answers: sent, app removed, refused, try later', () => {
    const answers = fixture('fcm-answers.json');
    expect(fcmOutcome(answers.sent.status, answers.sent.body)).toEqual({ ok: true, id: expect.stringContaining('projects/lotus-home-app/messages/') });
    expect(fcmOutcome(answers.unregistered.status, answers.unregistered.body)).toEqual({ ok: false, failure: 'subscription_gone' });
    expect(fcmOutcome(answers.invalid.status, answers.invalid.body)).toEqual({ ok: false, failure: 'provider_rejected' });
    expect(fcmOutcome(answers.quota.status, answers.quota.body)).toEqual({ ok: false, failure: 'provider_unreachable' });
  });

  it('APNs: an ES256 provider token and an HTTP/2 request to the right host and topic', () => {
    const token = apnsProviderToken('ABC123DEFG', 'TEAM123456', ec.privateKey, now);
    const [head, claims, signature] = token.split('.');
    expect(JSON.parse(Buffer.from(head!, 'base64url').toString())).toEqual({ alg: 'ES256', kid: 'ABC123DEFG' });
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({ iss: 'TEAM123456', iat: 1796983200 });
    expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey(ec.publicKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature!, 'base64url'))).toBe(true);
    const device = 'a'.repeat(64);
    const sandbox = apnsRequest({ environment: 'sandbox', bundleId: 'com.lotushome.app', deviceToken: device, providerToken: token, message });
    expect(sandbox.url).toBe(`https://api.sandbox.push.apple.com/3/device/${device}`);
    expect(sandbox.headers).toMatchObject({ authorization: `bearer ${token}`, 'apns-topic': 'com.lotushome.app', 'apns-push-type': 'alert' });
    expect(JSON.parse(sandbox.body.toString())).toMatchObject({ aps: { alert: { title: 'Diwali sale', body: '20% off today' } }, whin_delivery: message.deliveryId });
    expect(apnsRequest({ environment: 'production', bundleId: 'com.lotushome.app', deviceToken: device, providerToken: token, message }).url.startsWith('https://api.push.apple.com/3/device/')).toBe(true);
  });

  it('APNs answers: sent, app removed, refused, try later', () => {
    const answers = fixture('apns-answers.json');
    expect(apnsOutcome(answers.sent.status, answers.sent.apnsId, answers.sent.body)).toEqual({ ok: true, id: answers.sent.apnsId });
    expect(apnsOutcome(answers.unregistered.status, undefined, answers.unregistered.body)).toEqual({ ok: false, failure: 'subscription_gone' });
    expect(apnsOutcome(answers.badToken.status, undefined, answers.badToken.body)).toEqual({ ok: false, failure: 'subscription_gone' });
    expect(apnsOutcome(answers.badTopic.status, undefined, answers.badTopic.body)).toEqual({ ok: false, failure: 'provider_rejected' });
    expect(apnsOutcome(answers.busy.status, undefined, answers.busy.body)).toEqual({ ok: false, failure: 'provider_unreachable' });
  });

  it('practice tokens: "gone…" (Android) and eight zeros (iOS) answer "app removed"', () => {
    expect(practiceGone(appEndpoint('android', 'gone-device-token-123456'))).toBe(true);
    expect(practiceGone(appEndpoint('ios', `00000000${'b'.repeat(56)}`))).toBe(true);
    expect(practiceGone(appEndpoint('android', 'dQw4w9WgXcQ:APA91bHpractice'))).toBe(false);
  });
});
