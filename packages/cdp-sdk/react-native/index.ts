// WHIN-MKT CDP SDK for React Native (M21-02): the TypeScript core with AsyncStorage (kept only after
// analytics consent), the app's name and version, a device id, and a flush when the app goes to
// the background. No native code: it runs wherever React Native runs fetch.
import { CdpClient, type ClientOptions, type KeyValueStorage } from '../src/core';

export * from '../src/core';

/** @react-native-async-storage/async-storage (or anything with the same three calls). */
export type AsyncStorageLike = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

/** react-native's AppState. */
export type AppStateLike = { addEventListener(type: 'change', listener: (state: string) => void): { remove(): void } | void };

export type ReactNativeOptions = Omit<ClientOptions, 'platform' | 'storage'> & {
  asyncStorage: AsyncStorageLike;
  appState?: AppStateLike;
};

export function asyncStorageAdapter(store: AsyncStorageLike): KeyValueStorage {
  return { get: (key) => store.getItem(key), set: (key, value) => store.setItem(key, value), remove: (key) => store.removeItem(key) };
}

export function createReactNativeClient(options: ReactNativeOptions): CdpClient {
  const { asyncStorage, appState, ...rest } = options;
  const client = new CdpClient({ ...rest, storage: asyncStorageAdapter(asyncStorage), platform: 'react_native' });
  // Send what is waiting when the person leaves the app.
  appState?.addEventListener('change', (state) => {
    if (state === 'background' || state === 'inactive') void client.flush();
  });
  return client;
}
