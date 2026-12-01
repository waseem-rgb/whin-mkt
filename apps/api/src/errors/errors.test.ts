import { Controller, Get, type INestApplication, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setUpApp } from '../app-setup.js';
import { ApiError } from './api-error.js';
import { ApiErrorFilter } from './api-error.filter.js';
import { ALL_MESSAGES, LANGUAGES, languageFrom } from './messages.js';
import { requestIdFrom } from './request-id.js';

@Controller('test-errors')
class ThrowingController {
  @Get('fields')
  fields(): never {
    throw ApiError.invalidFields([{ field: 'name', code: 'field_required' }]);
  }

  @Get('crash')
  crash(): never {
    throw new Error('secret detail that must not reach the caller');
  }
}

@Module({
  controllers: [ThrowingController],
  providers: [{ provide: APP_FILTER, useClass: ApiErrorFilter }],
})
class ErrorsTestModule {}

describe('error format (M00-02)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ErrorsTestModule] }).compile();
    app = setUpApp(moduleRef.createNestApplication({ logger: false }));
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('an unknown route answers 404 in the standard format with the request id', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/no-such-thing')
      .set('X-Request-ID', 'test-ref-0001')
      .expect(404);
    expect(response.body).toEqual({
      error: { code: 'not_found', message: 'We could not find what you asked for.', requestId: 'test-ref-0001' },
    });
    expect(response.headers['x-request-id']).toBe('test-ref-0001');
  });

  it('field problems list each field with its own message, in Arabic when asked', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/test-errors/fields')
      .set('Accept-Language', 'ar-AE,ar;q=0.9,en;q=0.5')
      .expect(400);
    expect(response.headers['content-language']).toBe('ar');
    expect(response.body.error.code).toBe('validation_failed');
    expect(response.body.error.fields).toEqual([
      { field: 'name', code: 'field_required', message: 'هذا الحقل مطلوب.' },
    ]);
  });

  it('answers in Hindi when asked', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/test-errors/fields')
      .set('Accept-Language', 'hi-IN')
      .expect(400);
    expect(response.body.error.message).toBe('कुछ फ़ील्ड पर ध्यान देना ज़रूरी है।');
  });

  it('an unexpected error is a plain 500 that never leaks its details', async () => {
    const response = await request(app.getHttpServer()).get('/v1/test-errors/crash').expect(500);
    expect(response.body.error.code).toBe('internal_error');
    expect(JSON.stringify(response.body)).not.toContain('secret detail');
    expect(response.body.error.requestId).toBeTruthy();
  });

  it('a request id that could carry text into logs is replaced', () => {
    expect(requestIdFrom('ok-id-1234')).toBe('ok-id-1234');
    expect(requestIdFrom('<script>alert(1)</script>')).not.toContain('<');
    expect(requestIdFrom(undefined)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('every error code has English, Arabic and Hindi text', () => {
    for (const [code, texts] of Object.entries(ALL_MESSAGES)) {
      for (const language of LANGUAGES) expect(texts[language], `${code}.${language}`).toBeTruthy();
    }
  });

  it('picks the best supported language from Accept-Language', () => {
    expect(languageFrom(undefined)).toBe('en');
    expect(languageFrom('fr-FR,hi;q=0.8')).toBe('hi');
    expect(languageFrom('en;q=0.2,ar;q=0.9')).toBe('ar');
    expect(languageFrom('de')).toBe('en');
  });
});
