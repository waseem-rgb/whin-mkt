import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

describe('settings (M00-02)', () => {
  const good = {
    DATABASE_APP_URL: 'postgres://whinmkt_app:x@127.0.0.1:5434/whinmkt',
    BETTER_AUTH_SECRET: 'a-local-test-secret-of-at-least-32-chars',
  };

  it('uses port 4200 and development by default', () => {
    expect(loadConfig(good)).toEqual({
      nodeEnv: 'development',
      apiPort: 4200,
      apiHost: '127.0.0.1',
      databaseAppUrl: good.DATABASE_APP_URL,
      webOrigin: 'http://localhost:3200',
      smtpUrl: 'smtp://127.0.0.1:1026',
      mailFrom: 'WHIN-MKT <no-reply@whin-mkt.test>',
      authSecret: good.BETTER_AUTH_SECRET,
      sessionCookiePrefix: 'whinmkt',
    });
  });

  it('names every problem at once', () => {
    expect(() => loadConfig({ API_PORT: 'abc', NODE_ENV: 'staging' })).toThrow(ConfigError);
    try {
      loadConfig({ API_PORT: 'abc', NODE_ENV: 'staging' });
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('NODE_ENV');
      expect(message).toContain('API_PORT');
      expect(message).toContain('DATABASE_APP_URL');
      expect(message).toContain('BETTER_AUTH_SECRET');
    }
  });

  it('refuses a database address that is not PostgreSQL', () => {
    expect(() => loadConfig({ ...good, DATABASE_APP_URL: 'mysql://x' })).toThrow(/postgres/);
  });
});
