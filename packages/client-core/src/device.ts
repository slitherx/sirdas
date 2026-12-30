import { createCompositeIdentityV1 } from '@open-e2ee/signal-protocol-sdk/keys';
import { createPreKeyUpload, type PreKeySetupOptions } from '@sirdas/e2ee';
import type { DeviceDto } from '@sirdas/shared';
import { ApiError, type ApiClient } from './api.js';
import type { SignalSession, SignalSessionManager } from './signal.js';
import type { AsyncKeyValueStore, MediaStore, MessageStore } from './types.js';

const OWNER_KEY = 'sirdas.owner';

export interface DeviceBootstrapOptions {
  api: ApiClient;
  signal: SignalSessionManager;
  messageStore: MessageStore;
  mediaStore?: MediaStore;
  ownerStore: AsyncKeyValueStore;
  device: { name: string; platform: 'web' | 'ios' | 'android' };
  preKeyCounts?: PreKeySetupOptions;
}

export interface DeviceWipeOptions {
  signal: SignalSessionManager;
  messageStore: MessageStore;
  mediaStore?: MediaStore;
  ownerStore: AsyncKeyValueStore;
}

/**
 * Bağlı cihaz (deviceId 2–5) hesap kimliğini mevcut bir cihazdan aktarmadan
 * açılamaz. Bu hata, istemcinin cihaz bağlama ekranını göstermesi için atılır.
 */
export class LinkRequiredError extends Error {
  constructor(public readonly deviceId: number) {
    super('Bu cihaz henüz hesabınıza bağlı değil. Bağlantı koduyla ekleyin.');
    this.name = 'LinkRequiredError';
  }
}

/**
 * Giriş sonrası cihazı hazırlar (çoklu cihaz).
 *
 * - Cihaz 1 (birincil): kimlik gerekirse bu cihazda üretilir.
 * - Cihaz 2–5 (bağlı): hesap kimliğinin bu cihaza aktarılmış olması gerekir;
 *   yoksa `LinkRequiredError` ile cihaz bağlama akışına yönlendirilir.
 * - Mevcut cihaz kaydı ve yerel kimlik eşleşiyorsa oturum korunur.
 * - Oturum token'ı cihaza bağlanır (refresh token cihaz numarasını taşır).
 */
export async function bootstrapDevice(
  userId: string,
  options: DeviceBootstrapOptions,
): Promise<SignalSession> {
  const { api, signal, messageStore, ownerStore, device } = options;
  const owner = await ownerStore.getItem(OWNER_KEY);
  if (owner && owner !== userId) {
    await signal.wipe();
    await messageStore.clear();
    await options.mediaStore?.clear();
    await api.setDeviceId(null);
  }
  await ownerStore.setItem(OWNER_KEY, userId);

  let storedDeviceId = await api.getDeviceId();
  let serverDevice: DeviceDto | null = null;
  try {
    const response = await api.getMyDevice();
    if (typeof response.boundDeviceId === 'number') {
      // Token bir cihaza bağlıysa o cihaz numarası kesin kaynaktır.
      storedDeviceId = response.boundDeviceId;
      await api.setDeviceId(response.boundDeviceId);
      serverDevice = response.device;
    } else {
      // Token henüz cihaza bağlı değil (yeni giriş/kayıt): yalnızca bu
      // tarayıcının kayıtlı cihazı varsa onu dikkate al.
      serverDevice = storedDeviceId !== null ? response.device : null;
    }
  } catch (error) {
    if (error instanceof ApiError && error.code === 'DEVICE_REPLACED') {
      // Bu cihaz başka bir cihazdan kaldırılmış: yerel durum artık kullanılamaz.
      await api.clearTokens();
      await api.setDeviceId(null);
      await signal.wipe();
      await messageStore.clear();
      await ownerStore.removeItem(OWNER_KEY);
    }
    throw error;
  }

  if (serverDevice) {
    if (serverDevice.registrationId === null) {
      // Cihaz satırı var ama bağlama/anahtar yükleme tamamlanmamış.
      await signal.wipe();
      await messageStore.clear();
      await options.mediaStore?.clear();
      throw new LinkRequiredError(serverDevice.deviceId);
    }
    let current: SignalSession | null = null;
    if (serverDevice.deviceId === 1) {
      current = await signal.open(userId, 1);
    } else {
      try {
        // Bağlı cihaz: hesap kimliği bu cihazın deposinde olmalı.
        current = await signal.open(userId, serverDevice.deviceId);
      } catch {
        current = null;
      }
    }
    if (current) {
      const localIdentity = await current.storage.getIdentityKey();
      const localIdentityJson = localIdentity
        ? JSON.stringify(createCompositeIdentityV1(localIdentity))
        : null;
      const serverIdentityJson = serverDevice.identity ? JSON.stringify(serverDevice.identity) : null;
      const reusable = localIdentityJson !== null && serverIdentityJson === localIdentityJson;
      if (reusable) {
        // Cihaz bağlı token'ı tazele (eski istemciden yükseltme dahil).
        await api.refreshTokens();
        return current;
      }
      if (serverDevice.deviceId === 1) {
        // Birincil cihaz: aynı cihaz numarasıyla kimliği ve prekey'leri yenile.
        await signal.wipe();
        const renewed = await signal.open(userId, 1);
        const upload = await createPreKeyUpload(renewed.storage, options.preKeyCounts);
        await api.uploadKeys(upload);
        await api.refreshTokens();
        return renewed;
      }
    }
    // Bağlı cihazın yerel hesap kimliği yok/uyuşmuyor: yeniden bağlanması gerekir.
    await signal.wipe();
    await messageStore.clear();
    await options.mediaStore?.clear();
    throw new LinkRequiredError(serverDevice.deviceId);
  }

  // Bu tarayıcı/cihaz için kayıt yok: yeni cihaz ekle.
  await signal.wipe();
  await messageStore.clear();
  await options.mediaStore?.clear();
  const registered = await api.registerDevice(device);
  await api.setDeviceId(registered.device.deviceId);
  if (registered.device.deviceId > 1) {
    // Bağlı cihazlar hesap kimliğini mevcut bir cihazdan aktarmalıdır.
    throw new LinkRequiredError(registered.device.deviceId);
  }
  const current = await signal.open(userId, 1);
  const upload = await createPreKeyUpload(current.storage, options.preKeyCounts);
  await api.uploadKeys(upload);
  await api.refreshTokens();
  return current;
}

/** Çıkışta cihazdaki tüm yerel kripto ve geçmiş verisini temizler. */
export async function wipeLocalDevice(options: DeviceWipeOptions): Promise<void> {
  await options.signal.wipe();
  await options.messageStore.clear();
  await options.mediaStore?.clear();
  await options.ownerStore.removeItem(OWNER_KEY);
}
