import * as SecureStore from 'expo-secure-store';
import type { AsyncKeyValueStore } from '@sirdas/client-core';

/**
 * Token ve cihaz sahipliği gibi küçük sırlar için platform deposu.
 * Native: expo-secure-store (Keychain / Keystore).
 */
export const secureKeyValueStore: AsyncKeyValueStore = {
  async getItem(key) {
    return SecureStore.getItemAsync(key);
  },
  async setItem(key, value) {
    await SecureStore.setItemAsync(key, value);
  },
  async removeItem(key) {
    await SecureStore.deleteItemAsync(key);
  },
};
