/**
 * Sirdas E2EE katmanı.
 *
 * Sinyal protokolünün (PQXDH + Double Ratchet + ML-KEM) uygulamasını
 * OpenE2EE SDK'sına devreder. Bu paket yalnızca:
 *  - cihaz istemcisini kurar,
 *  - ilk kurulumda prekey üretip sunucuya yüklenecek AÇIK paketi döndürür,
 *  - sunucudan gelen AÇIK paketle oturum kurmayı ve mesaj şifrelemeyi sağlar.
 *
 * Özel anahtarlar SDK'nın platform deposunda (IndexedDB / SecureStore + SQLCipher)
 * kalır ve bu modülün dışına çıkmaz.
 */
import {
  createSignalProtocolClient,
  type PreKeyBundle,
  type SignalProtocolLocalStore,
} from '@open-e2ee/signal-protocol-sdk';
import {
  createCompositeIdentityV1,
  generateEcOneTimePreKeys,
  generateEcSignedPreKey,
  generateKemOneTimePreKeys,
  generateKyberLastResortPreKey,
} from '@open-e2ee/signal-protocol-sdk/keys';
import type {
  KeyUploadPayload,
  OneTimePreKeyUploadPayload,
  PreKeyBundleDto,
} from '@sirdas/shared';

export type E2eeClient = Awaited<ReturnType<typeof createSignalProtocolClient>>;

export interface CreateE2eeClientOptions {
  userId: string;
  deviceId: number;
  storage: SignalProtocolLocalStore;
}

/**
 * Cihaz için Sinyal protokolü istemcisini açar.
 * Bu istemci her cihazda tekildir; aynı depoyu iki sekme/örnek aynı anda açmayın.
 */
export async function createE2eeClient(options: CreateE2eeClientOptions): Promise<E2eeClient> {
  return createSignalProtocolClient({
    identity: { userId: options.userId, deviceId: options.deviceId },
    adapters: { storage: options.storage },
    // Tarayıcı/Expo deposu bağlamına göre içerik kurtarma kapalıdır:
    // sunucuda düz metin yedeği tutulmaz. Geçici yeniden gönderimler SDK içinde yönetilir.
    protocol: { contentRecovery: { mode: 'off' } },
  });
}

export interface PreKeySetupOptions {
  ecOneTimeCount?: number;
  kemOneTimeCount?: number;
}

/**
 * İlk kurulum: imzalı EC prekey, son çare ML-KEM prekey ve tek kullanımlık
 * prekey havuzunu üretir; özel anahtarları yerel depoya yazar ve yalnızca
 * açık kısmı sunucuya yüklenebilecek biçimde döndürür.
 */
export async function createPreKeyUpload(
  storage: SignalProtocolLocalStore,
  options: PreKeySetupOptions = {},
): Promise<KeyUploadPayload> {
  const ecOneTimeCount = options.ecOneTimeCount ?? 40;
  const kemOneTimeCount = options.kemOneTimeCount ?? 8;
  const identity = await storage.getIdentityKey();
  if (!identity) {
    throw new Error('Cihaz kimliği bulunamadı; önce E2EE istemcisini oluşturun.');
  }

  const signed = await generateEcSignedPreKey(identity);
  await storage.storeEcSignedPreKey(signed);

  const ecOneTime = await generateEcOneTimePreKeys(ecOneTimeCount);
  await storage.storeEcOneTimePreKeys(ecOneTime);

  const lastResort = await generateKyberLastResortPreKey(identity);
  await storage.storeKyberPreKey(lastResort);

  const kemOneTime = await generateKemOneTimePreKeys(identity, kemOneTimeCount);
  await storage.storeKemOneTimePreKeys(kemOneTime);

  return {
    registrationId: identity.registrationId,
    identity: createCompositeIdentityV1(identity),
    ecSignedPreKey: {
      keyId: signed.keyId,
      publicKey: signed.publicKey,
      signature: signed.signature,
    },
    ecOneTimePreKeys: ecOneTime.map((key) => ({ keyId: key.keyId, publicKey: key.publicKey })),
    kemOneTimePreKeys: kemOneTime.map((key) => ({
      keyId: key.keyId,
      publicKey: key.publicKey,
      signature: key.signature,
    })),
    kemLastResortPreKey: {
      keyId: lastResort.keyId,
      publicKey: lastResort.publicKey,
      signature: lastResort.signature,
    },
  };
}

export interface OneTimePreKeySetupOptions {
  ecOneTimeCount?: number;
  kemOneTimeCount?: number;
  ecStartId?: number;
  kemStartId?: number;
}

/**
 * Tek kullanımlık prekey havuzunu büyütür. İmzalı EC prekey ve son çare KEM
 * anahtarı değiştirilmez; böylece rotasyon sırasında uçuş halindeki
 * paketlerin çözülebilirliği korunur. Çağıran taraf, sunucuda daha önce
 * kullanılmış ID'lerle çakışmaması için başlangıç ID'lerini sunucudaki
 * `max*KeyId + 1` değerlerinden (ve yerel kalan anahtarların üstünden) vermelidir.
 */
export async function createOneTimePreKeyUpload(
  storage: SignalProtocolLocalStore,
  options: OneTimePreKeySetupOptions = {},
): Promise<OneTimePreKeyUploadPayload> {
  const ecCount = Math.max(0, options.ecOneTimeCount ?? 0);
  const kemCount = Math.max(0, options.kemOneTimeCount ?? 0);
  if (ecCount === 0 && kemCount === 0) return { ecOneTimePreKeys: [], kemOneTimePreKeys: [] };
  const identity = await storage.getIdentityKey();
  if (!identity) {
    throw new Error('Cihaz kimliği bulunamadı; önce E2EE istemcisini oluşturun.');
  }

  const ecOneTime = ecCount > 0 ? await generateEcOneTimePreKeys(ecCount, options.ecStartId ?? 0) : [];
  if (ecOneTime.length > 0) await storage.storeEcOneTimePreKeys(ecOneTime);

  const kemOneTime = kemCount > 0 ? await generateKemOneTimePreKeys(identity, kemCount, options.kemStartId ?? 0) : [];
  if (kemOneTime.length > 0) await storage.storeKemOneTimePreKeys(kemOneTime);

  return {
    ecOneTimePreKeys: ecOneTime.map((key) => ({ keyId: key.keyId, publicKey: key.publicKey })),
    kemOneTimePreKeys: kemOneTime.map((key) => ({
      keyId: key.keyId,
      publicKey: key.publicKey,
      signature: key.signature,
    })),
  };
}

/**
 * Sunucudan gelen tel formatındaki paketi SDK tipine daraltır.
 * Şekil sunucuda doğrulanmıştır; burada yalnızca tip dönüşümü yapılır.
 */
export function asPreKeyBundle(bundle: PreKeyBundleDto): PreKeyBundle {
  return bundle as unknown as PreKeyBundle;
}

export type { PreKeyBundle, SignalProtocolLocalStore };
