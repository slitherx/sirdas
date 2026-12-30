import type { AsyncKeyValueStore } from '@sirdas/client-core';

function webStorage(): Storage | null {
  return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
}

/** Expo web test/önizleme içindir; native'de SecureStore kullanılır. */
export const secureKeyValueStore: AsyncKeyValueStore = {
  async getItem(key) {
    return webStorage()?.getItem(key) ?? null;
  },
  async setItem(key, value) {
    webStorage()?.setItem(key, value);
  },
  async removeItem(key) {
    webStorage()?.removeItem(key);
  },
};
