import type { SignalProtocolLocalStore } from '@open-e2ee/signal-protocol-sdk';
import { expoStore } from '@open-e2ee/signal-protocol-sdk/local/store/expo';
import { deleteDatabaseAsync } from 'expo-sqlite';
import { SecureStoreVault } from '@open-e2ee/signal-protocol-sdk/local/vault/expo-secure-store';

export const EXPO_STORE_DB_NAME = 'open-e2ee-signal-protocol.db';

export async function createSignalStorage(): Promise<SignalProtocolLocalStore> {
  return expoStore();
}

/**
 * SDK 16.0.0'ın Expo deposu `open-e2ee-signal-protocol.db` dosyasını ve
 * `signal_protocol_sqlite_key.<ad>` kasasını kullanır. Bu adlar SDK sürümüne
 * bağlıdır; SDK yükseltmelerinde yeniden test edilmelidir.
 */
export async function deleteSignalStorage(): Promise<void> {
  try {
    await deleteDatabaseAsync(EXPO_STORE_DB_NAME);
  } catch {
    // dosya yoksa veya silinemiyorsa kasa temizliği yine denenir
  }
  const vault = new SecureStoreVault();
  for (const slot of [
    `signal_protocol_sqlite_key.${EXPO_STORE_DB_NAME}`,
    `signal_protocol_sqlite_pending_key.${EXPO_STORE_DB_NAME}`,
  ]) {
    try {
      await vault.deleteSecret(slot);
    } catch {
      // yoksay
    }
  }
}
