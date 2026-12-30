import type { AuthTokens, LocalMessage } from '@sirdas/shared';

/** SecureStore / localStorage / AsyncStorage benzeri asenkron anahtar-değer deposu. */
export interface AsyncKeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface TokenStore {
  load(): Promise<AuthTokens | null>;
  save(tokens: AuthTokens): Promise<void>;
  clear(): Promise<void>;
}

/**
 * Uygulama geçmişi deposu. Düz metin yalnızca cihazda tutulur.
 * Web: IndexedDB; mobil: AsyncStorage/SQLite.
 */
export interface MessageStore {
  loadMessages(): Promise<LocalMessage[]>;
  putMessage(message: LocalMessage): Promise<void>;
  getMeta<T>(key: string): Promise<T | null>;
  setMeta(key: string, value: unknown): Promise<void>;
  clear(): Promise<void>;
}

/**
 * Cihazda şifresi çözülmüş ek verileri (resim/dosya baytları) tutan depo.
 * Web: IndexedDB; mobil: AsyncStorage (MVP) / ileride dosya sistemi.
 */
export interface MediaStore {
  put(id: string, data: Uint8Array): Promise<void>;
  get(id: string): Promise<Uint8Array | null>;
  delete(id: string): Promise<void>;
  clear(): Promise<void>;
}

/** Tarayıcı ve React Native WebSocket'inin ortak alt kümesi. */
export interface SocketLike {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  close(code?: number, reason?: string): void;
}
