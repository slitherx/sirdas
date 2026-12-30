import { gcm } from '@noble/ciphers/aes.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { MAX_ATTACHMENT_BYTES, type LocalAttachment } from '@sirdas/shared';

/**
 * Şifreli ek ilkelleri.
 *
 * Dosya baytları cihazda rastgele 256 bit anahtar + 96 bit nonce ile
 * AES-256-GCM kullanılarak şifrelenir. Anahtar ve nonce yalnızca uçtan uca
 * şifreli mesaj gövdesinde taşınır; sunucu yalnızca opak şifreli metni görür.
 * Düz metnin SHA-256 özeti, çözme sonrası bütünlük doğrulaması için saklanır.
 */

export interface AttachmentMeta {
  name: string;
  mime: string;
  size: number;
  key: string;
  iv: string;
  sha256: string;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('Güvenli rastgele sayı üreteci kullanılamıyor.');
  }
  cryptoObj.getRandomValues(out);
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Geçersiz ek anahtar biçimi.');
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
  return out;
}

function toHex(bytes: Uint8Array): string {
  let result = '';
  for (const byte of bytes) result += byte.toString(16).padStart(2, '0');
  return result;
}

export function sanitizeAttachmentName(name: string): string {
  const cleaned = name
    .replace(/[\\/\u0000-\u001f\u007f]/g, '_')
    .trim()
    .slice(0, 120);
  return cleaned || 'dosya';
}

export function sanitizeAttachmentMime(mime: string): string {
  const cleaned = mime.trim().toLowerCase().slice(0, 100);
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(cleaned) ? cleaned : 'application/octet-stream';
}

export function encryptAttachment(input: {
  name: string;
  mime: string;
  data: Uint8Array;
}): { ciphertext: Uint8Array; meta: AttachmentMeta } {
  if (input.data.length === 0) throw new Error('Boş dosya eklenemez.');
  if (input.data.length > MAX_ATTACHMENT_BYTES) {
    throw new Error(`Dosya en fazla ${Math.floor(MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB olabilir.`);
  }
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const ciphertext = gcm(key, iv).encrypt(input.data);
  return {
    ciphertext,
    meta: {
      name: sanitizeAttachmentName(input.name),
      mime: sanitizeAttachmentMime(input.mime),
      size: input.data.length,
      key: toBase64Url(key),
      iv: toBase64Url(iv),
      sha256: toHex(sha256(input.data)),
    },
  };
}

export function decryptAttachment(input: {
  ciphertext: Uint8Array;
  meta: Pick<LocalAttachment, 'key' | 'iv' | 'sha256'>;
}): Uint8Array {
  const key = fromBase64Url(input.meta.key);
  const iv = fromBase64Url(input.meta.iv);
  if (key.length !== 32 || iv.length !== 12) throw new Error('Ek anahtarı/IV uzunluğu geçersiz.');
  const plaintext = gcm(key, iv).decrypt(input.ciphertext);
  if (toHex(sha256(plaintext)) !== input.meta.sha256) {
    throw new Error('Ek bütünlük doğrulaması başarısız.');
  }
  return plaintext;
}
