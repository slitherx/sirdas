import {
  MessengerEngine as CoreMessengerEngine,
  type ConnectionState,
  type EngineState,
  type SocketLike,
} from '@sirdas/client-core';
import { api } from './api';
import { webMessageStore } from './localdb';
import { webMediaStore } from './media';
import { signalManager } from './signal';

export type { ConnectionState, EngineState };

/**
 * Web adaptörü: platformdan bağımsız `MessengerEngine`'e tarayıcının
 * WebSocket, görünürlük ve rastgele kimlik üretimini bağlar.
 */
export class MessengerEngine extends CoreMessengerEngine {
  constructor(userId: string) {
    super({
      userId,
      api,
      signal: signalManager,
      messageStore: webMessageStore,
      mediaStore: webMediaStore,
      wsBaseUrl: api.wsBaseUrl,
      createSocket: (url) => new WebSocket(url) as unknown as SocketLike,
      isVisible: () => document.visibilityState === 'visible',
      subscribeVisibility: (listener) => {
        window.addEventListener('visibilitychange', listener);
        return () => window.removeEventListener('visibilitychange', listener);
      },
      generateId: () => crypto.randomUUID(),
    });
  }
}
