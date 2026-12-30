import {
  bootstrapDevice as coreBootstrapDevice,
  wipeLocalDevice as coreWipeLocalDevice,
} from '@sirdas/client-core';
import { api, webKeyValueStore } from './api';
import { webMessageStore } from './localdb';
import { webMediaStore } from './media';
import { signalManager } from './signal';

function browserLabel(): string {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Web · Edge';
  if (/Firefox\//.test(ua)) return 'Web · Firefox';
  if (/Chrome\//.test(ua)) return 'Web · Chrome';
  if (/Safari\//.test(ua)) return 'Web · Safari';
  return 'Web tarayıcı';
}

/** Giriş sonrası cihazı hazırlar; mantık `@sirdas/client-core` içindedir. */
export async function bootstrapDevice(userId: string) {
  return coreBootstrapDevice(userId, {
    api,
    signal: signalManager,
    messageStore: webMessageStore,
    mediaStore: webMediaStore,
    ownerStore: webKeyValueStore,
    device: { name: browserLabel(), platform: 'web' },
  });
}

/** Çıkışta cihazdaki tüm yerel kripto ve geçmiş verisini temizler. */
export async function wipeLocalDevice(): Promise<void> {
  await coreWipeLocalDevice({
    signal: signalManager,
    messageStore: webMessageStore,
    mediaStore: webMediaStore,
    ownerStore: webKeyValueStore,
  });
}

export function hasSignalSession(): boolean {
  return signalManager.getSession() !== null;
}
