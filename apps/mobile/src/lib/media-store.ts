import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MediaStore } from '@sirdas/client-core';

const PREFIX = 'sirdas.media.v1.';
const INDEX = 'sirdas.media.index.v1';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  let result = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0;
    const b = bytes[index + 1] ?? 0;
    const c = bytes[index + 2] ?? 0;
    result += BASE64_ALPHABET[a >> 2];
    result += BASE64_ALPHABET[((a & 3) << 4) | (b >> 4)];
    result += index + 1 < bytes.length ? BASE64_ALPHABET[((b & 15) << 2) | (c >> 6)] : '=';
    result += index + 2 < bytes.length ? BASE64_ALPHABET[c & 63] : '=';
  }
  return result;
}

function base64ToBytes(value: string): Uint8Array {
  const cleaned = value.replace(/=+$/g, '');
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of cleaned) {
    const index = BASE64_ALPHABET.indexOf(char);
    if (index < 0) continue;
    buffer = (buffer << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

async function readIndex(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(INDEX);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

/**
 * Mobil ek deposu (MVP): şifresi çözülmüş baytlar AsyncStorage'da base64
 * olarak tutulur. Büyük dosyalar için ileride dosya sistemine/SQLite'a taşınmalı;
 * cihaz deposu şifrelemesi native build'de doğrulanmalıdır.
 */
export const mobileMediaStore: MediaStore = {
  async put(id, data) {
    await AsyncStorage.setItem(PREFIX + id, bytesToBase64(data));
    const ids = await readIndex();
    if (!ids.includes(id)) {
      ids.push(id);
      await AsyncStorage.setItem(INDEX, JSON.stringify(ids));
    }
  },
  async get(id) {
    const raw = await AsyncStorage.getItem(PREFIX + id);
    return raw ? base64ToBytes(raw) : null;
  },
  async delete(id) {
    await AsyncStorage.removeItem(PREFIX + id);
    const ids = (await readIndex()).filter((item) => item !== id);
    await AsyncStorage.setItem(INDEX, JSON.stringify(ids));
  },
  async clear() {
    const ids = await readIndex();
    if (ids.length > 0) await AsyncStorage.multiRemove(ids.map((id) => PREFIX + id));
    await AsyncStorage.removeItem(INDEX);
  },
};
