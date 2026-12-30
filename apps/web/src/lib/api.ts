import {
  ApiError,
  createApiClient,
  createTokenStore,
  type AsyncKeyValueStore,
} from '@sirdas/client-core';

export { ApiError };

// VITE_API_URL boş bırakılırsa API aynı origin'den (ör. Nginx ters vekili) sunulur.
const configuredApiUrl = import.meta.env.VITE_API_URL as string | undefined;
export const API_BASE = (
  configuredApiUrl === undefined
    ? 'http://127.0.0.1:4000'
    : configuredApiUrl.trim() === ''
      ? window.location.origin
      : configuredApiUrl.trim()
).replace(/\/+$/, '');

/** Web için localStorage tabanlı anahtar-değer adaptörü. */
export const webKeyValueStore: AsyncKeyValueStore = {
  async getItem(key) {
    return localStorage.getItem(key);
  },
  async setItem(key, value) {
    localStorage.setItem(key, value);
  },
  async removeItem(key) {
    localStorage.removeItem(key);
  },
};

export const api = createApiClient({
  baseUrl: API_BASE,
  tokenStore: createTokenStore(webKeyValueStore),
  deviceStore: webKeyValueStore,
  onAuthExpired: () => {
    window.dispatchEvent(new CustomEvent('sirdas:auth-expired'));
  },
});

export const WS_BASE = api.wsBaseUrl;
