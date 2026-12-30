import { AppState, Platform } from 'react-native';
import {
  MessengerEngine,
  SignalSessionManager,
  bootstrapDevice as coreBootstrapDevice,
  createApiClient,
  createTokenStore,
  randomUuidV4,
  wipeLocalDevice as coreWipeLocalDevice,
  type SocketLike,
} from '@sirdas/client-core';
import { mobileMessageStore } from './message-store';
import { mobileMediaStore } from './media-store';
import { secureKeyValueStore } from './secure-store';
import { createSignalStorage, deleteSignalStorage } from './signal-storage';

/**
 * Android emülatöründe host makine 10.0.2.2'dir. iOS simülatörü, web ve
 * aynı cihazdaki geliştirme için 127.0.0.1 kullanılır. Fiziksel cihazda
 * EXPO_PUBLIC_API_URL'i makinenin LAN adresine ayarlayın (http://192.168.x.x:4000).
 */
const defaultApiBase = Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://127.0.0.1:4000';
export const MOBILE_API_BASE = (process.env.EXPO_PUBLIC_API_URL ?? defaultApiBase).replace(/\/+$/, '');

const authExpiredListeners = new Set<() => void>();

export function onMobileAuthExpired(listener: () => void): () => void {
  authExpiredListeners.add(listener);
  return () => {
    authExpiredListeners.delete(listener);
  };
}

export const mobileApi = createApiClient({
  baseUrl: MOBILE_API_BASE,
  tokenStore: createTokenStore(secureKeyValueStore),
  deviceStore: secureKeyValueStore,
  onAuthExpired: () => {
    for (const listener of [...authExpiredListeners]) listener();
  },
});

export const mobileSignalManager = new SignalSessionManager({
  createStorage: createSignalStorage,
  deleteStorage: deleteSignalStorage,
});

function platform(): 'web' | 'ios' | 'android' {
  if (Platform.OS === 'ios') return 'ios';
  if (Platform.OS === 'android') return 'android';
  return 'web';
}

function deviceName(): string {
  if (Platform.OS === 'ios') return 'Sırdaş · iOS';
  if (Platform.OS === 'android') return 'Sırdaş · Android';
  return 'Sırdaş · Web (Expo)';
}

export async function bootstrapMobileDevice(userId: string) {
  return coreBootstrapDevice(userId, {
    api: mobileApi,
    signal: mobileSignalManager,
    messageStore: mobileMessageStore,
    mediaStore: mobileMediaStore,
    ownerStore: secureKeyValueStore,
    device: { name: deviceName(), platform: platform() },
  });
}

export async function wipeMobileDevice(): Promise<void> {
  await coreWipeLocalDevice({
    signal: mobileSignalManager,
    messageStore: mobileMessageStore,
    mediaStore: mobileMediaStore,
    ownerStore: secureKeyValueStore,
  });
}

let appVisible = Platform.OS === 'web' || AppState.currentState === 'active';

export function createMobileMessengerEngine(userId: string): MessengerEngine {
  return new MessengerEngine({
    userId,
    api: mobileApi,
    signal: mobileSignalManager,
    messageStore: mobileMessageStore,
    mediaStore: mobileMediaStore,
    wsBaseUrl: mobileApi.wsBaseUrl,
    createSocket: (url) => new WebSocket(url) as unknown as SocketLike,
    isVisible: () => appVisible,
    subscribeVisibility: (listener) => {
      const subscription = AppState.addEventListener('change', (state) => {
        appVisible = state === 'active';
        listener();
      });
      return () => subscription.remove();
    },
    generateId: randomUuidV4,
  });
}
