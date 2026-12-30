import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { MediaStore } from '@sirdas/client-core';

const DB_NAME = 'sirdas-media';
const STORE = 'blobs';

interface MediaDb extends DBSchema {
  blobs: {
    key: string;
    value: { id: string; data: ArrayBuffer };
  };
}

let dbPromise: Promise<IDBPDatabase<MediaDb>> | null = null;

function getDb(): Promise<IDBPDatabase<MediaDb>> {
  if (!dbPromise) {
    dbPromise = openDB<MediaDb>(DB_NAME, 1, {
      upgrade(db) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      },
    });
  }
  return dbPromise;
}

function copyBuffer(data: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

/** Şifresi çözülmüş ek baytları cihazdaki IndexedDB'de (sirdas-media) tutulur. */
export const webMediaStore: MediaStore = {
  async put(id, data) {
    const db = await getDb();
    await db.put(STORE, { id, data: copyBuffer(data) });
  },
  async get(id) {
    const db = await getDb();
    const row = await db.get(STORE, id);
    return row ? new Uint8Array(row.data) : null;
  },
  async delete(id) {
    const db = await getDb();
    await db.delete(STORE, id);
  },
  async clear() {
    try {
      const db = await getDb();
      await db.clear(STORE);
    } catch {
      // veritabanı hiç açılmamış olabilir
    }
  },
};
