import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MessageStore } from '@sirdas/client-core';
import type { LocalMessage } from '@sirdas/shared';

const MESSAGES_KEY = 'sirdas.messages.v1';
const META_KEY = 'sirdas.meta.v1';

let messagesCache: LocalMessage[] | null = null;
let metaCache: Record<string, unknown> | null = null;
let messagesWrite: Promise<void> = Promise.resolve();
let metaWrite: Promise<void> = Promise.resolve();

async function ensureMessages(): Promise<LocalMessage[]> {
  if (messagesCache !== null) return messagesCache;
  try {
    const raw = await AsyncStorage.getItem(MESSAGES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    messagesCache = Array.isArray(parsed) ? (parsed as LocalMessage[]) : [];
  } catch {
    messagesCache = [];
  }
  return messagesCache;
}

async function ensureMeta(): Promise<Record<string, unknown>> {
  if (metaCache !== null) return metaCache;
  try {
    const raw = await AsyncStorage.getItem(META_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    metaCache = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    metaCache = {};
  }
  return metaCache;
}

function persistMessages(): Promise<void> {
  const snapshot = JSON.stringify(messagesCache ?? []);
  messagesWrite = messagesWrite
    .catch(() => undefined)
    .then(() => AsyncStorage.setItem(MESSAGES_KEY, snapshot));
  return messagesWrite;
}

function persistMeta(): Promise<void> {
  const snapshot = JSON.stringify(metaCache ?? {});
  metaWrite = metaWrite
    .catch(() => undefined)
    .then(() => AsyncStorage.setItem(META_KEY, snapshot));
  return metaWrite;
}

/**
 * Mobil uygulama geçmişi. Düz metin yalnızca cihazda tutulur.
 * E2EE protokol durumu (anahtarlar/oturumlar) ayrıca SQLCipher deposundadır.
 *
 * Not: İlk iskelette geçmiş AsyncStorage'da tutulur. Üretim öncesi büyük
 * geçmişler için expo-sqlite'a taşınması ve cihaz şifrelemesiyle korunması
 * önerilir (bkz. docs/04-mobil.md).
 */
export const mobileMessageStore: MessageStore = {
  async loadMessages() {
    return [...(await ensureMessages())];
  },
  async putMessage(message) {
    const list = await ensureMessages();
    const index = list.findIndex((item) => item.key === message.key);
    if (index >= 0) list[index] = message;
    else list.push(message);
    await persistMessages();
  },
  async getMeta<T>(key: string) {
    const meta = await ensureMeta();
    const value = meta[key];
    return value === undefined ? null : (value as T);
  },
  async setMeta(key, value) {
    const meta = await ensureMeta();
    meta[key] = value;
    await persistMeta();
  },
  async clear() {
    await Promise.allSettled([messagesWrite, metaWrite]);
    messagesCache = [];
    metaCache = {};
    await AsyncStorage.multiRemove([MESSAGES_KEY, META_KEY]);
  },
};
