import type { SignalProtocolLocalStore } from '@open-e2ee/signal-protocol-sdk';
import { createE2eeClient, type E2eeClient } from '@sirdas/e2ee';

export interface SignalSession {
  userId: string;
  deviceId: number;
  storage: SignalProtocolLocalStore;
  client: E2eeClient;
}

export interface SignalSessionManagerOptions {
  createStorage: () => Promise<SignalProtocolLocalStore>;
  deleteStorage: () => Promise<void>;
  deviceId?: number;
}

/** Platformdan bağımsız, tek örnekli Sinyal protokolü oturum yöneticisi. */
export class SignalSessionManager {
  private session: SignalSession | null = null;

  constructor(private readonly options: SignalSessionManagerOptions) {}

  getSession(): SignalSession | null {
    return this.session;
  }

  /** Ham protokol deposu (cihaz bağlama sırasında kimlik aktarımı için). */
  async createStorage(): Promise<SignalProtocolLocalStore> {
    return this.options.createStorage();
  }

  async open(userId: string, deviceId?: number): Promise<SignalSession> {
    if (
      this.session &&
      this.session.userId === userId &&
      (deviceId === undefined || this.session.deviceId === deviceId)
    ) {
      return this.session;
    }
    await this.close();
    const resolvedDeviceId = deviceId ?? this.options.deviceId ?? 1;
    const storage = await this.options.createStorage();
    try {
      const client = await createE2eeClient({ userId, deviceId: resolvedDeviceId, storage });
      this.session = { userId, deviceId: resolvedDeviceId, storage, client };
      return this.session;
    } catch (error) {
      await closeStorage(storage);
      throw error;
    }
  }

  async close(): Promise<void> {
    const current = this.session;
    if (!current) return;
    this.session = null;
    try {
      await current.client.stop();
    } catch {
      // yoksay
    }
    await closeStorage(current.storage);
  }

  async wipe(): Promise<void> {
    await this.close();
    await this.options.deleteStorage();
  }
}

async function closeStorage(storage: SignalProtocolLocalStore): Promise<void> {
  const closable = storage as unknown as { close?: () => void | Promise<void> };
  try {
    await closable.close?.();
  } catch {
    // yoksay
  }
}
