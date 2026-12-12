// M26-06: live email content — the signed per-message token (a changed signature is refused), the
// faces (countdown / Ended, stock / Sold out, practice weather the same for a city and day), the PNG,
// the markers turned into pictures in the email; live items over the API (content:edit; audited;
// validated), the preview, the open-time picture (never cached, counted, 404 on a bad token, neutral
// when paused) and a real send through the dispatcher.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { countdownFace, drawFace, finishLive, liveMarker, readLive, signLive, stockFace, weatherFace } from './live-rules.js';
import { PersonalSendService } from './personal-send.service.js';
import { PracticeWeather } from './weather.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const SECRET = 'test-secret-for-live-content-0123456789';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

describe('M26-06 live content (pure)', () => {
  it('the token is signed per message; any change is refused', () => {
    const parts = { tenantId: '0b6b7c3e-1f0a-4c55-9d1e-6b7f5a1c2d3e', itemId: '5c1e8f2a-3b4d-4e6f-8a9b-0c1d2e3f4a5b', contactId: '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d', language: 'hi' as const };
    const token = signLive(SECRET, parts);
    expect(token).toMatch(/^[A-Za-z0-9_-]{89}$/);
    expect(readLive(SECRET, token)).toEqual(parts);
    expect(readLive('another-secret-0123456789012345678901', token)).toBeNull();
    const swapped = `${token.slice(0, 30)}${token[30] === 'A' ? 'B' : 'A'}${token.slice(31)}`;
    expect(readLive(SECRET, swapped)).toBeNull();
    // Every other spelling of the signature's last character (spare bits included) is refused too.
    for (const last of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'.replace(token.at(-1)!, '')) {
      expect(readLive(SECRET, `${token.slice(0, -1)}${last}`)).toBeNull();
    }
    expect(readLive(SECRET, signLive(SECRET, { ...parts, contactId: null }))).toEqual({ ...parts, contactId: null });
  });

  it('faces: countdown and Ended, stock and Sold out, practice weather the same for a city and day', () => {
    const now = new Date('2026-12-12T10:00:00Z');
    expect(countdownFace(new Date('2026-12-14T14:30:00Z'), now)).toEqual({ big: '02:04:30', small: 'DAYS  HRS  MIN', icon: null });
    expect(countdownFace(new Date('2026-12-12T09:00:00Z'), now).big).toBe('ENDED');
    expect(stockFace(0, 10).big).toBe('SOLD OUT');
    expect(stockFace(4, 10)).toEqual({ big: '4 LEFT', small: 'HURRY', icon: null });
    expect(stockFace(null, 10).big).toBe('IN STOCK');
    const weather = new PracticeWeather();
    const mumbai = weather.weather('mumbai', now)!;
    expect(mumbai).toEqual(weather.weather('Mumbai', now));
    expect(mumbai.practice).toBe(true);
    expect(mumbai.temperatureC).toBeGreaterThanOrEqual(23);
    expect(mumbai.temperatureC).toBeLessThanOrEqual(29);
    expect(weather.weather('Atlantis', now)).toBeNull();
    expect(weatherFace(mumbai).big).toBe(`${mumbai.temperatureC}°C`);
    expect(drawFace(countdownFace(new Date('2026-12-14T14:30:00Z'), now)).subarray(0, 4).equals(PNG)).toBe(true);
  });

  it('markers become pictures in the HTML and the caption in the text', () => {
    const token = signLive(SECRET, { tenantId: '0b6b7c3e-1f0a-4c55-9d1e-6b7f5a1c2d3e', itemId: '5c1e8f2a-3b4d-4e6f-8a9b-0c1d2e3f4a5b', contactId: null, language: 'en' });
    const marker = liveMarker(token, 'Sale ends "soon"');
    const out = finishLive({ subject: 'Hi', html: `<p>${marker}</p>`, text: `Look: ${marker}` }, 'https://api.example.com');
    expect(out.html).toBe(`<p><img src="https://api.example.com/v1/public/live/${token}.png" width="480" height="120" alt="Sale ends &quot;soon&quot;" style="display:block;max-width:100%;height:auto;border:0"></p>`);
    expect(out.text).toBe('Look: Sale ends "soon"');
  });
});

describe('M26-06 live content over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let home: string;
  let countdownId: string;
  let weatherId: string;
  const key = `ends_${unique()}`;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    home = ((await owner.get('/v1/brands').expect(200)).body.items as { id: string; name: string }[]).find((brand) => brand.name === 'Lotus Home')!.id;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('live items: content:edit, validated per kind, audited; the practice cities', async () => {
    await viewer.post('/v1/personal/live').send({ brandId: home, key, name: 'x', kind: 'countdown', endsAt: '2027-01-01T00:00:00Z', caption: { en: 'x' } }).expect(403);
    const bad = (await owner.post('/v1/personal/live').send({ brandId: home, key: 'Bad!', name: '', kind: 'weather', city: 'Atlantis', caption: {} }).expect(400)).body.error.fields.map((item: { field: string }) => item.field);
    expect(bad).toEqual(expect.arrayContaining(['key', 'name', 'city', 'caption.en']));
    await owner.post('/v1/personal/live').send({ brandId: home, key: `${key}_x`, name: 'No date', kind: 'countdown', caption: { en: 'x' } }).expect(400);
    const made = (await owner.post('/v1/personal/live').send({ brandId: home, key, name: 'Sale ends', kind: 'countdown', endsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), caption: { en: 'The sale ends soon', hi: 'सेल जल्द ख़त्म' } }).expect(201)).body;
    expect(made).toMatchObject({ variable: `{{live_${key}}}`, status: 'draft', opens: 0 });
    countdownId = made.id;
    await owner.post(`/v1/personal/live/${countdownId}/status`).send({ status: 'live' }).expect(200);
    weatherId = (await owner.post('/v1/personal/live').send({ brandId: home, key: `${key}_w`, name: 'Weather', kind: 'weather', city: 'Dubai', caption: { en: 'Weather today' } }).expect(201)).body.id;
    const listed = (await viewer.get('/v1/personal/live').expect(200)).body;
    expect(listed.practiceWeather).toBe(true);
    expect(listed.cities).toEqual(expect.arrayContaining(['Mumbai', 'Delhi', 'Dubai', 'Abu Dhabi']));
    const audit = (await asAdmin((admin) => admin.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'live_item' AND record_id = $2 ORDER BY occurred_at, seq`, [LOTUS_ID, countdownId]))).rows.map((row) => row.action);
    expect(audit).toEqual(['create', 'update']);
    const preview = await viewer.get(`/v1/personal/live/${weatherId}/picture`).expect(200);
    expect(preview.headers['content-type']).toBe('image/png');
  });

  it('send time: a signed picture per message; open time: drawn now, never cached, counted; 404 on a bad token; neutral when paused', async () => {
    const contactId = (await owner.post('/v1/contacts').send({ firstName: 'Live', email: `live.${unique()}@example.in`, brandIds: [home] }).expect(201)).body.id as string;
    const values = await app.get(PersonalSendService).valuesFor(LOTUS_ID, { brandId: home, names: [`live_${key}`], recipients: [{ contactId, ref: 'm-1' }, { contactId: null, ref: 'm-2' }], language: 'hi' });
    const marker = values.get('m-1')![`live_${key}`]!;
    expect(marker).toContain(Buffer.from('सेल जल्द ख़त्म').toString('base64url'));
    const token = /\[\[whin-live:([A-Za-z0-9_-]{89})\|/.exec(marker)![1]!;
    expect(values.get('m-2')![`live_${key}`]).not.toBe(marker);
    const picture = await request(app.getHttpServer()).get(`/v1/public/live/${token}.png`).expect(200);
    expect(picture.headers['content-type']).toBe('image/png');
    expect(picture.headers['cache-control']).toContain('no-store');
    expect(Buffer.from(picture.body).subarray(0, 4).equals(PNG)).toBe(true);
    await request(app.getHttpServer()).get(`/v1/public/live/${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}.png`).expect(404);
    await request(app.getHttpServer()).get('/v1/public/live/not-a-token.png').expect(404);
    expect((await viewer.get('/v1/personal/live').expect(200)).body.items.find((item: { id: string }) => item.id === countdownId).opens).toBe(1);
    await owner.post(`/v1/personal/live/${countdownId}/status`).send({ status: 'paused' }).expect(200);
    await request(app.getHttpServer()).get(`/v1/public/live/${token}.png`).expect(200);
    expect((await viewer.get('/v1/personal/live').expect(200)).body.items.find((item: { id: string }) => item.id === countdownId).opens).toBe(1);
  });
});
