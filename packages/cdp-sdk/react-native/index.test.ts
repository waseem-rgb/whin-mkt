// M21-02: the React Native wrapper — AsyncStorage after consent, the app's details, flush on background.
import { describe, expect, it } from 'vitest';
import type { TransportRequest } from '../src/core';
import { createReactNativeClient } from './index';

describe('M21-02 React Native wrapper', () => {
  it('keeps ids in AsyncStorage after consent, names the app and device, and flushes when the app goes to the background', async () => {
    const values = new Map<string, string>();
    const asyncStorage = {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => void values.set(key, value),
      removeItem: async (key: string) => void values.delete(key),
    };
    let listener: ((state: string) => void) | null = null;
    const sent: TransportRequest[] = [];
    const client = createReactNativeClient({
      writeKey: `whcdp_${'r'.repeat(43)}`,
      endpoint: 'http://api.test/v1/public/cdp/batch',
      asyncStorage,
      appState: { addEventListener: (_type, fn) => void (listener = fn) },
      app: { name: 'Lotus', version: '2.1.0' },
      deviceId: 'device-abcdefgh',
      flushAt: 100,
      setTimer: () => 0,
      clearTimer: () => {},
      transport: async (request) => {
        sent.push(request);
        return { status: 200 };
      },
    });
    await client.screen('Cart');
    expect(values.size).toBe(0);
    await client.consent({ analytics: true });
    await client.screen('Checkout', { step: 2 });
    expect(values.get('whin_cdp_anonymous_id')).toMatch(/^a-/);
    listener!('background');
    await client.flush();
    const batch = JSON.parse(sent[0]!.body).batch;
    expect(batch).toHaveLength(2);
    expect(batch[0].context).toMatchObject({ consent: { analytics: false }, app: { name: 'Lotus', version: '2.1.0' } });
    expect(batch[0].context.device).toBeUndefined();
    expect(batch[1]).toMatchObject({ type: 'screen', name: 'Checkout', anonymousId: values.get('whin_cdp_anonymous_id'), context: { device: { id: 'device-abcdefgh' } } });
  });
});
