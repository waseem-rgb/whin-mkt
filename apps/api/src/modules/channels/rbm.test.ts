// M20-05: Google RBM requests and webhooks with recorded answers and no network.
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseServiceAccount } from '../push/app-push.js';
import { agentMessageBody, capabilityAnswer, capabilityRequest, practiceCapable, rbmTokenRequest, readWebhook, sendAnswer, sendRequest, STOP_WORDS, webhookBody } from './rbm.js';

const answers = JSON.parse(readFileSync(new URL('./fixtures/rbm-answers.json', import.meta.url), 'utf8'));
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const account = parseServiceAccount(JSON.stringify({ type: 'service_account', project_id: 'lotus-rbm', private_key: rsa.privateKey, client_email: 'rbm@lotus-rbm.iam.gserviceaccount.com', token_uri: 'https://oauth2.googleapis.com/token' }))!;
const card = { kind: 'card' as const, title: 'Diwali sale', text: '20% off home decor', imageUrl: 'https://lotus.example/diwali.jpg', buttons: [{ type: 'url' as const, text: 'Shop now', url: 'https://lotus.example/sale' }, { type: 'reply' as const, text: 'Not now' }] };

describe('M20-05 RBM requests', () => {
  it('a token for the RBM scope, signed with the service account', () => {
    const request = rbmTokenRequest(account, new Date('2026-12-11T10:00:00Z'));
    const [head, claims, signature] = new URLSearchParams(request.body!.toString()).get('assertion')!.split('.');
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toMatchObject({ scope: 'https://www.googleapis.com/auth/rcsbusinessmessaging', iss: account.clientEmail });
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${head}.${claims}`);
    expect(verifier.verify(rsa.publicKey, Buffer.from(signature!, 'base64url'))).toBe(true);
  });

  it('capability check and send: the right address, a rich card with chips, the answers read', () => {
    const capability = capabilityRequest('lotus_agent', '+91 98200 31676', 'tok', 'req-1');
    expect(capability.url).toBe('https://rcsbusinessmessaging.googleapis.com/v1/phones/%2B919820031676/capabilities?requestId=req-1&agentId=lotus_agent');
    expect(capabilityAnswer(answers.capable.status)).toBe('capable');
    expect(capabilityAnswer(answers.notCapable.status)).toBe('not_capable');
    const send = sendRequest('lotus_agent', '+919820031676', 'tok', 'msg-1', card);
    expect(send.url).toContain('/phones/%2B919820031676/agentMessages?messageId=msg-1&agentId=lotus_agent');
    expect(JSON.parse(send.body!.toString())).toEqual(agentMessageBody(card));
    expect(agentMessageBody(card)).toMatchObject({
      contentMessage: { richCard: { standaloneCard: { cardContent: { title: 'Diwali sale', description: '20% off home decor', media: { contentInfo: { fileUrl: 'https://lotus.example/diwali.jpg' } }, suggestions: [{ action: { openUrlAction: { url: 'https://lotus.example/sale' } } }, { reply: { text: 'Not now' } }] } } } },
    });
    expect(agentMessageBody({ kind: 'text', text: 'Hello', buttons: [] })).toEqual({ contentMessage: { text: 'Hello' } });
    expect(sendAnswer(answers.sent.status, answers.sent.body)).toEqual({ ok: true, id: expect.stringContaining('agentMessages/') });
    expect(sendAnswer(answers.notCapable.status, answers.notCapable.body)).toEqual({ ok: false, failure: 'rcs_not_capable' });
    expect(sendAnswer(answers.denied.status, answers.denied.body)).toEqual({ ok: false, failure: 'credential_rejected' });
    expect(sendAnswer(answers.busy.status, answers.busy.body)).toEqual({ ok: false, failure: 'provider_unreachable' });
  });

  it('webhooks: signed with the client token; delivered, read, a reply and a suggestion click; the verification call', () => {
    const token = 'client-token-123';
    const delivered = webhookBody({ eventType: 'DELIVERED', eventId: 'ev-1', messageId: 'msg-1', senderPhoneNumber: '+919820031676', sendTime: '2026-12-11T10:00:05Z' }, token);
    expect(readWebhook(Buffer.from(delivered.body), delivered.signature, token)).toMatchObject({ kind: 'status', status: 'delivered', eventId: 'ev-1', messageId: 'msg-1' });
    expect(readWebhook(Buffer.from(delivered.body), delivered.signature, 'another-token')).toBeNull();
    expect(readWebhook(Buffer.from(delivered.body), undefined, token)).toBeNull();
    const read = webhookBody({ eventType: 'READ', eventId: 'ev-2', messageId: 'msg-1' }, token);
    expect(readWebhook(Buffer.from(read.body), read.signature, token)).toMatchObject({ kind: 'status', status: 'read' });
    const reply = webhookBody({ senderPhoneNumber: '+919820031676', messageId: 'user-1', text: 'STOP' }, token);
    expect(readWebhook(Buffer.from(reply.body), reply.signature, token)).toMatchObject({ kind: 'reply', text: 'STOP', phone: '+919820031676' });
    const chip = webhookBody({ senderPhoneNumber: '+919820031676', messageId: 'user-2', suggestionResponse: { postbackData: 'whin_reply_2', text: 'Not now' } }, token);
    expect(readWebhook(Buffer.from(chip.body), chip.signature, token)).toMatchObject({ kind: 'reply', text: 'Not now', postback: 'whin_reply_2' });
    expect(readWebhook(Buffer.from(JSON.stringify({ clientToken: token, secret: 's-1' })), undefined, token)).toEqual({ kind: 'verify', secret: 's-1' });
    expect(readWebhook(Buffer.from(JSON.stringify({ clientToken: 'nope', secret: 's-1' })), undefined, token)).toBeNull();
    expect(STOP_WORDS.test('stop')).toBe(true);
    expect(STOP_WORDS.test('إيقاف')).toBe(true);
    expect(STOP_WORDS.test('stop the music please')).toBe(false);
  });

  it('practice agent: a number ending in 9 cannot receive RCS', () => {
    expect(practiceCapable('+971501234567')).toBe(true);
    expect(practiceCapable('+971501234569')).toBe(false);
  });
});
