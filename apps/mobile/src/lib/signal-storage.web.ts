import type { SignalProtocolLocalStore } from '@open-e2ee/signal-protocol-sdk';
import { indexedDbStore } from '@open-e2ee/signal-protocol-sdk/local/store/web';

/** Expo web yalnızca test/önizleme içindir; native'de SQLCipher kullanılır. */
export async function createSignalStorage(): Promise<SignalProtocolLocalStore> {
  return indexedDbStore();
}

export async function deleteSignalStorage(): Promise<void> {
  try {
    const databases = await indexedDB.databases();
    for (const info of databases) {
      if (info.name && /signal-protocol|open-e2ee/i.test(info.name)) {
        indexedDB.deleteDatabase(info.name);
      }
    }
  } catch {
    try {
      indexedDB.deleteDatabase('signal-protocol-storage');
    } catch {
      // yoksay
    }
  }
}
