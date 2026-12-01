import { describe, expect, it } from 'vitest';
import { ConfigError, LOCAL_EXAMPLE_INTEGRATIONS_KEY, LOCAL_EXAMPLE_SECRET, loadConfig } from './config.js';

describe('settings (M00-02)', () => {
  const good = {
    DATABASE_APP_URL: 'postgres://whinmkt_app:x@127.0.0.1:5434/whinmkt',
    BETTER_AUTH_SECRET: 'a-local-test-secret-of-at-least-32-chars',
    INTEGRATIONS_KEY: 'a-local-test-integrations-key-of-32-chars-or-more',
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
      integrationsKey: good.INTEGRATIONS_KEY,
      integrationsAllowPrivateHosts: [],
      apiPublicUrl: 'http://localhost:4200',
      signUpEnabled: true,
    });
  });

  it('M00-11: SIGNUP_ENABLED=false switches company sign-up off (on by default)', () => {
    expect(loadConfig({ ...good, SIGNUP_ENABLED: 'false' }).signUpEnabled).toBe(false);
    expect(loadConfig({ ...good, SIGNUP_ENABLED: 'true' }).signUpEnabled).toBe(true);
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
      expect(message).toContain('INTEGRATIONS_KEY');
    }
  });

  it('refuses a database address that is not PostgreSQL', () => {
    expect(() => loadConfig({ ...good, DATABASE_APP_URL: 'mysql://x' })).toThrow(/postgres/);
  });

  it('production refuses the example secret and a non-https web address (M00-04 review)', () => {
    const production = { ...good, NODE_ENV: 'production', WEB_ORIGIN: 'https://mkt.whinerp.example', API_PUBLIC_URL: 'https://api.mkt.whinerp.example' };
    expect(() => loadConfig({ ...production, BETTER_AUTH_SECRET: LOCAL_EXAMPLE_SECRET })).toThrow(/BETTER_AUTH_SECRET/);
    expect(() => loadConfig({ ...production, BETTER_AUTH_SECRET: 'x'.repeat(30) + '-change-me' })).toThrow(/local example/);
    expect(() => loadConfig({ ...production, BETTER_AUTH_SECRET: 'short' })).toThrow(/at least 32/);
    expect(() => loadConfig({ ...production, WEB_ORIGIN: 'http://mkt.whinerp.example' })).toThrow(/https/);
    expect(loadConfig(production).webOrigin).toBe('https://mkt.whinerp.example');
    // On this Mac the example secret is fine.
    expect(loadConfig({ ...good, BETTER_AUTH_SECRET: LOCAL_EXAMPLE_SECRET }).authSecret).toBe(LOCAL_EXAMPLE_SECRET);
  });

  it('production refuses the example INTEGRATIONS_KEY (M00-10)', () => {
    const production = { ...good, NODE_ENV: 'production', WEB_ORIGIN: 'https://mkt.whinerp.example', API_PUBLIC_URL: 'https://api.mkt.whinerp.example' };
    expect(() => loadConfig({ ...production, INTEGRATIONS_KEY: LOCAL_EXAMPLE_INTEGRATIONS_KEY })).toThrow(/INTEGRATIONS_KEY is the local example/);
    expect(() => loadConfig({ ...production, INTEGRATIONS_KEY: 'y'.repeat(30) + '-change-me' })).toThrow(/INTEGRATIONS_KEY/);
    expect(() => loadConfig({ ...production, INTEGRATIONS_KEY: 'short' })).toThrow(/INTEGRATIONS_KEY must be at least 32/);
    expect(loadConfig(production).integrationsKey).toBe(good.INTEGRATIONS_KEY);
    // On this Mac the example key is fine.
    expect(loadConfig({ ...good, INTEGRATIONS_KEY: LOCAL_EXAMPLE_INTEGRATIONS_KEY }).integrationsKey).toBe(LOCAL_EXAMPLE_INTEGRATIONS_KEY);
  });

  it('production refuses the private-host allow-list and a non-https public API address (M00-10 review)', () => {
    const production = { ...good, NODE_ENV: 'production', WEB_ORIGIN: 'https://mkt.whinerp.example', API_PUBLIC_URL: 'https://api.mkt.whinerp.example' };
    expect(() => loadConfig({ ...production, INTEGRATIONS_ALLOW_PRIVATE_HOSTS: 'localhost:4000' })).toThrow(/INTEGRATIONS_ALLOW_PRIVATE_HOSTS is for local mode only/);
    expect(() => loadConfig({ ...production, API_PUBLIC_URL: 'http://api.mkt.whinerp.example' })).toThrow(/API_PUBLIC_URL must start with https/);
    expect(loadConfig(production).apiPublicUrl).toBe('https://api.mkt.whinerp.example');
    // Locally: a list of host:port, nothing else.
    expect(loadConfig({ ...good, INTEGRATIONS_ALLOW_PRIVATE_HOSTS: 'LocalHost:4000, 127.0.0.1:4000' }).integrationsAllowPrivateHosts).toEqual(['localhost:4000', '127.0.0.1:4000']);
    expect(() => loadConfig({ ...good, INTEGRATIONS_ALLOW_PRIVATE_HOSTS: 'localhost' })).toThrow(/host:port/);
  });
});
