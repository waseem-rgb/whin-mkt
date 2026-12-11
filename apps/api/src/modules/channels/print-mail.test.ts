// M20-10: Lob and PostGrid requests, address checks, pieces and tracking events, with recorded answers and no network.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addressProblems, lobPieceRequest, lobSignature, lobVerifyAnswer, lobVerifyRequest, merge, pieceAnswer, postgridPieceRequest, postgridVerifyAnswer, practiceCheck, readLob, readPostgrid, sideHtml, verifyLob } from './print-mail.js';

const answers = JSON.parse(readFileSync(new URL('./fixtures/mail-answers.json', import.meta.url), 'utf8'));
const to = { name: 'Ana Ruiz', line1: '210 King St', line2: null, city: 'San Francisco', region: 'CA', postalCode: '94107', country: 'US' };
const from = { name: 'Desert Bloom', line1: '1 Sheikh Zayed Rd', line2: null, city: 'Dubai', region: null, postalCode: null, country: 'AE' };

describe('M20-10 print partners', () => {
  it('a complete address; the practice check reads the postal code format and the countries served', () => {
    expect(addressProblems({ line1: '', city: 'Pune', country: 'IN', postalCode: '' })).toEqual(['line1', 'postalCode']);
    expect(addressProblems({ line1: 'Villa 4', city: 'Dubai', country: 'AE', postalCode: null })).toEqual([]);
    expect(practiceCheck({ ...to, country: 'IN', postalCode: '411001' })).toEqual({ ok: true });
    expect(practiceCheck({ ...to, country: 'IN', postalCode: '41100' })).toEqual({ ok: false, reason: 'address_undeliverable' });
    expect(practiceCheck({ ...to, country: 'FR', postalCode: '75001' })).toEqual({ ok: false, reason: 'country_not_served' });
    expect(practiceCheck({ ...to, line1: ' ' })).toEqual({ ok: false, reason: 'address_incomplete' });
  });

  it('merge fields and the printed side (escaped; right to left for Arabic)', () => {
    expect(merge('Hello {{firstName}} in {{ city }}{{nothing}}!', { firstName: 'Ana', city: 'SF' })).toBe('Hello Ana in SF!');
    expect(sideHtml('<b>Sale</b>\n20%', true)).toContain('dir="rtl"');
    expect(sideHtml('<b>Sale</b>\n20%', false)).toContain('&lt;b&gt;Sale&lt;/b&gt;<br>20%');
  });

  it('Lob: the US check, a postcard, errors mapped to retry or stop', () => {
    const verify = lobVerifyRequest('test_key', to);
    expect(verify.url).toBe('https://api.lob.com/v1/us_verifications');
    expect(verify.headers.Authorization).toBe(`Basic ${Buffer.from('test_key:').toString('base64')}`);
    expect(lobVerifyAnswer(answers.lobVerifyDeliverable.status, answers.lobVerifyDeliverable.body)).toEqual({ ok: true });
    expect(lobVerifyAnswer(answers.lobVerifyUndeliverable.status, answers.lobVerifyUndeliverable.body)).toEqual({ ok: false, reason: 'address_undeliverable' });
    const piece = lobPieceRequest({ key: 'k', format: 'postcard', to, from, front: 'Front', back: 'Back', rtl: false, reference: 'msg-1' });
    expect(piece.url).toBe('https://api.lob.com/v1/postcards');
    expect(JSON.parse(piece.body)).toMatchObject({ size: '4x6', to: { address_zip: '94107', address_country: 'US' }, metadata: { whin: 'msg-1' } });
    expect(piece.headers['Idempotency-Key']).toBe('msg-1');
    expect(JSON.parse(lobPieceRequest({ key: 'k', format: 'letter', to, from, front: 'A', back: 'B', rtl: false, reference: 'msg-2' }).body)).toMatchObject({ color: false, use_type: 'marketing' });
    expect(pieceAnswer(answers.lobPostcard.status, answers.lobPostcard.body)).toEqual({ ok: true, id: 'psc_5c002b86ce47537a' });
    expect(pieceAnswer(answers.lobUnauthorized.status, answers.lobUnauthorized.body)).toEqual({ ok: false, failure: 'credential_rejected' });
    expect(pieceAnswer(answers.lobInvalid.status, answers.lobInvalid.body)).toEqual({ ok: false, failure: 'provider_rejected' });
    expect(pieceAnswer(503, '')).toEqual({ ok: false, failure: 'provider_unreachable' });
  });

  it('PostGrid: the check and a postcard', () => {
    expect(postgridVerifyAnswer(answers.postgridVerified.status, answers.postgridVerified.body)).toEqual({ ok: true });
    expect(postgridVerifyAnswer(answers.postgridFailed.status, answers.postgridFailed.body)).toEqual({ ok: false, reason: 'address_undeliverable' });
    const piece = postgridPieceRequest({ key: 'pg', format: 'postcard', to: { ...to, country: 'CA', postalCode: 'M5J 2N8' }, from, front: 'F', back: 'B', rtl: false, reference: 'msg-3' });
    expect(piece.headers['x-api-key']).toBe('pg');
    expect(JSON.parse(piece.body)).toMatchObject({ size: '6x4', to: { postalOrZip: 'M5J 2N8', countryCode: 'CA' } });
    expect(pieceAnswer(answers.postgridPostcard.status, answers.postgridPostcard.body)).toEqual({ ok: true, id: 'postcard_9ZTqA5bzP2fXQr' });
  });

  it('tracking events: Lob signed and recent only; statuses mapped', () => {
    const raw = Buffer.from(answers.lobEventMailed);
    const now = new Date('2027-03-11T10:00:30Z');
    const stamp = String(Math.floor(now.getTime() / 1000) - 20);
    const signature = lobSignature('whsec', stamp, raw);
    expect(verifyLob('whsec', stamp, signature, raw, now)).toBe(true);
    expect(verifyLob('whsec', stamp, signature, Buffer.from(`${answers.lobEventMailed} `), now)).toBe(false);
    expect(verifyLob('whsec', String(Number(stamp) - 900), lobSignature('whsec', String(Number(stamp) - 900), raw), raw, now)).toBe(false);
    expect(readLob(raw)).toEqual({ eventId: 'evt_9e84094c9368cfb4', pieceId: 'psc_5c002b86ce47537a', status: 'mailed' });
    expect(readLob(Buffer.from(answers.lobEventReturned))).toMatchObject({ status: 'returned', pieceId: 'ltr_4868c3b754655f90' });
    expect(readPostgrid(Buffer.from(answers.postgridEventCompleted))).toEqual({ eventId: 'event_1', pieceId: 'postcard_9ZTqA5bzP2fXQr', status: 'delivered' });
    expect(readLob(Buffer.from('nope'))).toBeNull();
  });
});
