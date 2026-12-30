import {
  authenticateTransferPacket,
  createDeviceBackup,
  decryptBackup,
  deriveTransferKeys,
  encryptBackup,
  generateTransferKeyPair,
  prepareNewDeviceTransfer,
  verifyTransferPacket,
  verifyTransferQRCode,
  wipeTransferKeys,
  type EncryptedBackup,
  type TransferKeyPair,
} from '@open-e2ee/signal-protocol-sdk/device';
import { generateRegistrationId } from '@open-e2ee/signal-protocol-sdk/keys';
import { createPreKeyUpload, type PreKeySetupOptions } from '@sirdas/e2ee';
import type { ApiClient } from './api.js';
import type { SignalSession, SignalSessionManager } from './signal.js';
import { randomUuidV4 } from './uuid.js';

/**
 * Cihaz bağlama (linked device) protokolü.
 *
 * Yeni cihaz, OpenE2EE SDK'nın cihaz aktarımı ilkelleriyle geçici bir ECDH
 * anahtar çifti ve tek kullanımlık bir "bağlantı kodu" (QR yükü) üretir.
 * Bağlantı kodu, kullanıcı tarafından mevcut cihaza kopyalanır (QR taranması
 * yerine panoya kopyalama). Mevcut cihaz yükü doğrular, hesap kimliğini
 * (yalnızca uzun ömürlü ACI kimlik anahtarları) AES-256-GCM ile şifreleyip
 * HMAC ile imzalar ve sunucuya bırakır. Sunucu yalnızca açık anahtarı ve
 * şifreli paketi görür; bağlantı kodunu, aktarım gizli anahtarını veya hesap
 * kimliğini göremez.
 *
 * Aktarım protokolü v2'nin gerektirdiği `secret` + iki geçici açık anahtar
 * HKDF'ye bağlanır; sunucu aktif araya girme yaparsa HMAC doğrulaması düşer.
 */
const LINK_PREFIX = 'SIRDAS-LINK:v1:';
const LINK_POLL_INTERVAL_MS = 1500;
const LINK_REQUEST_TIMEOUT_MS = 5 * 60 * 1000;
const BACKUP_MAX_AGE_MS = 15 * 60 * 1000;

const pendingLinks = new Map<string, TransferKeyPair>();

export interface PendingLink {
  requestId: string;
  /** Mevcut cihazda "Yeni cihaz bağla" alanına yapıştırılacak kod. */
  pairingCode: string;
}

/** Yeni cihazda bağlama isteği + bağlantı kodunu üretir. */
export async function startLinkRequest(api: ApiClient): Promise<PendingLink> {
  const { keyPair, qrCode } = await prepareNewDeviceTransfer({});
  const requestId = randomUuidV4();
  try {
    await api.createLinkRequest({ id: requestId, publicKey: keyPair.publicKey });
  } catch (error) {
    wipeTransferKeys(keyPair);
    throw error;
  }
  pendingLinks.set(requestId, keyPair);
  return { requestId, pairingCode: `${LINK_PREFIX}${requestId}:${qrCode}` };
}

export function parsePairingCode(code: string): { requestId: string; qrCode: string } {
  const trimmed = code.trim();
  if (!trimmed.startsWith(LINK_PREFIX)) {
    throw new Error('Bağlantı kodu biçimi geçersiz. Kodu yeni cihazdaki ekrandan eksiksiz kopyalayın.');
  }
  const rest = trimmed.slice(LINK_PREFIX.length);
  const separator = rest.indexOf(':');
  if (separator <= 0) {
    throw new Error('Bağlantı kodu biçimi geçersiz.');
  }
  return { requestId: rest.slice(0, separator), qrCode: rest.slice(separator + 1) };
}

/**
 * Mevcut (bağlı) cihazda yeni cihazın bağlantı kodunu onaylar ve hesap
 * kimliğinin şifreli aktarım paketini yükler. Cihazın kendi Sinyal oturumu
 * (dolayısıyla hesap kimliği) bulunmalıdır.
 */
export async function approveLinkCode(
  code: string,
  options: {
    api: ApiClient;
    signal: SignalSessionManager;
    device?: { platform?: 'web' | 'ios' | 'android' };
  },
): Promise<{ requestId: string }> {
  const { requestId, qrCode } = parsePairingCode(code);
  const qr = await verifyTransferQRCode(qrCode);
  const session = options.signal.getSession();
  if (!session) {
    throw new Error('Cihaz aktarımı için bu cihazda etkin bir şifreleme oturumu bulunmalı.');
  }
  const { request } = await options.api.getLinkRequest(requestId);
  if (request.publicKey !== qr.publicKey) {
    throw new Error('Bağlantı kodu bu istekle eşleşmiyor. Kodu yeniden kopyalayın.');
  }
  if (!qr.secret) {
    throw new Error('Bağlantı kodunda eşleme sırrı bulunamadı.');
  }
  const pairingSecret: string = qr.secret;
  const keyPair = await generateTransferKeyPair();
  try {
    const keys = await deriveTransferKeys(keyPair.privateKey, qr.publicKey, {
      secret: pairingSecret,
      senderPublicKey: keyPair.publicKey,
      receiverPublicKey: qr.publicKey,
      protocolVersion: qr.version,
    });
    const backup = await createDeviceBackup(session.storage as never, {
      ...(options.device?.platform === 'ios' || options.device?.platform === 'android'
        ? { platform: options.device.platform }
        : {}),
    });
    const encryptedBackup = await encryptBackup(backup, keys.encryptionKey);
    const packet = authenticateTransferPacket(
      {
        senderPublicKey: keyPair.publicKey,
        encryptedBackup,
        checksum: '',
        totalSize: 0,
        compressed: false,
      } as never,
      qr.publicKey,
      keys.authenticationKey,
    );
    await options.api.uploadLinkPacket(requestId, JSON.stringify(packet));
    return { requestId };
  } finally {
    wipeTransferKeys(keyPair);
  }
}

/** Yeni cihazda bekleyen bağlama isteğini iptal eder. */
export async function cancelLinkRequest(api: ApiClient, requestId: string): Promise<void> {
  const keyPair = pendingLinks.get(requestId);
  if (keyPair) {
    wipeTransferKeys(keyPair);
    pendingLinks.delete(requestId);
  }
  try {
    await api.deleteLinkRequest(requestId);
  } catch {
    // sunucuya ulaşılamasa bile yerel aktarım anahtarı temizlendi
  }
}

/**
 * Yeni cihaz: onay paketini bekler, doğrular/çözer, hesap kimliğini içe
 * aktarır, cihaza özel yeni bir registrationId + prekey paketi üretip yükler
 * ve oturum token'ını cihaza bağlar.
 */
export async function completeLinkRequest(
  requestId: string,
  options: {
    api: ApiClient;
    signal: SignalSessionManager;
    userId: string;
    preKeyCounts?: PreKeySetupOptions;
    pollIntervalMs?: number;
    timeoutMs?: number;
  },
): Promise<SignalSession> {
  const keyPair = pendingLinks.get(requestId);
  if (!keyPair) {
    throw new Error('Bağlama oturumu bulunamadı. Yeni bir kod oluşturup tekrar deneyin.');
  }
  try {
    const deadline = Date.now() + (options.timeoutMs ?? LINK_REQUEST_TIMEOUT_MS);
    const interval = options.pollIntervalMs ?? LINK_POLL_INTERVAL_MS;
    let packetJson: string | null = null;
    while (Date.now() < deadline) {
      const { request } = await options.api.getLinkRequest(requestId);
      if (request.packet) {
        packetJson = request.packet;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, interval));
    }
    if (!packetJson) {
      throw new Error('Bağlama onayı zaman aşımına uğradı. Yeni bir kod oluşturup tekrar deneyin.');
    }
    const packet = JSON.parse(packetJson) as {
      senderPublicKey: string;
      encryptedBackup: EncryptedBackup;
      protocolVersion?: number;
    };
    const keys = await deriveTransferKeys(keyPair.privateKey, packet.senderPublicKey, {
      secret: keyPair.secret,
      senderPublicKey: packet.senderPublicKey,
      receiverPublicKey: keyPair.publicKey,
      protocolVersion: packet.protocolVersion ?? 2,
    });
    verifyTransferPacket(packet as never, keyPair.publicKey, keys.authenticationKey);
    const backup = await decryptBackup(packet.encryptedBackup, keys.encryptionKey);
    if (!backup.identityKey?.dhKey?.privateKey || !backup.identityKey?.signingKey?.privateKey) {
      throw new Error('Aktarım paketinde hesap kimliği bulunamadı.');
    }
    if (Math.abs(Date.now() - backup.timestamp) > BACKUP_MAX_AGE_MS) {
      throw new Error('Aktarım paketinin süresi dolmuş. Yeni bir kod oluşturun.');
    }
    const deviceId = await options.api.getDeviceId();
    if (deviceId === null) {
      throw new Error('Cihaz kaydı bulunamadı; sayfayı yenileyip tekrar deneyin.');
    }
    // Hesap kimliğini bu cihazın deposuna aktar; cihaza özel yeni registrationId
    // ve prekey'ler üretilir (eski cihazın oturumları/prekey'leri aktarılmaz).
    await options.signal.wipe();
    const storage = await options.signal.createStorage();
    await storage.storeIdentityKey({
      ...backup.identityKey,
      registrationId: await generateRegistrationId(),
    } as never);
    try {
      await (storage as unknown as { close?: () => Promise<void> }).close?.();
    } catch {
      // depo kapanışı başarısız olsa da aynı kalıcı depo yeniden açılır
    }
    const session = await options.signal.open(options.userId, deviceId);
    const upload = await createPreKeyUpload(session.storage, options.preKeyCounts);
    await options.api.uploadKeys(upload);
    await options.api.refreshTokens();
    return session;
  } finally {
    wipeTransferKeys(keyPair);
    pendingLinks.delete(requestId);
    try {
      await options.api.deleteLinkRequest(requestId);
    } catch {
      // istek sunucuda süresi dolunca temizlenir
    }
  }
}
