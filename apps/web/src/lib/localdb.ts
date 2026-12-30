import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { MessageStore } from '@sirdas/client-core';
import type { LocalMessage } from '@sirdas/shared';

const DB_NAME = 'sirdas-local';
const DB_VERSION = 1;

interface SirdasDb extends DBSchema {
  messages: {
    key: string;
    value: LocalMessage;
    indexes: { 'by-conversation': string };
  };
  meta: {
    key: string;
    value: { key: string; value: unknown };
  };
}

let dbPromise: Promise<IDBPDatabase<SirdasDb>> | null = null;

function getDb(): Promise<IDBPDatabase<SirdasDb>> {
  if (!dbPromise) {
    dbPromise = openDB<SirdasDb>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const messages = db.createObjectStore('messages', { keyPath: 'key' });
        messages.createIndex('by-conversation', 'conversationId');
        db.createObjectStore('meta', { keyPath: 'key' });
      },
    });
  }
  return dbPromise;
}

export async function loadLocalMessages(): Promise<LocalMessage[]> {
  const db = await getDb();
  return db.getAll('messages');
}

export async function putLocalMessage(message: LocalMessage): Promise<void> {
  const db = await getDb();
  await db.put('messages', message);
}

export async function getMeta<T>(key: string): Promise<T | null> {
  const db = await getDb();
  const entry = await db.get('meta', key);
  return entry ? (entry.value as T) : null;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await getDb();
  await db.put('meta', { key, value });
}

/** Çıkışta cihazdaki düz metin geçmişi ve yardımcı meta verileri siler. */
export async function clearLocalData(): Promise<void> {
  try {
    const db = await getDb();
    await db.clear('messages');
    await db.clear('meta');
  } catch {
    // veritabanı hiç açılmamış olabilir
  }
}

/** Platformdan bağımsız motorun beklediği depo arayüzü. */
export const webMessageStore: MessageStore = {
  loadMessages: loadLocalMessages,
  putMessage: putLocalMessage,
  getMeta,
  setMeta,
  clear: clearLocalData,
};
