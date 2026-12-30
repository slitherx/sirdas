import { SignalSessionManager } from '@sirdas/client-core';
import { indexedDbStore } from '@open-e2ee/signal-protocol-sdk/local/store/web';

/**
 * Tarayıcıdaki tek Sinyal oturumu. Depo aynı origin'de tekildir; farklı
 * hesaplara geçerken `SignalSessionManager.wipe()` çağrılır.
 */
export const signalManager = new SignalSessionManager({
  createStorage: () => indexedDbStore(),
  deleteStorage: async () => {
    try {
      const databases = await indexedDB.databases();
      for (const info of databases) {
        if (info.name && /signal-protocol|open-e2ee/i.test(info.name)) {
          indexedDB.deleteDatabase(info.name);
        }
      }
    } catch {
      // indexedDB.databases desteklenmiyorsa varsayılan adı dene
      try {
        indexedDB.deleteDatabase('signal-protocol-storage');
      } catch {
        // yoksay
      }
    }
  },
});
