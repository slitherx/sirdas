import type {
  AccountExport,
  AuthResponse,
  AuthTokens,
  DeviceDto,
  DeviceRegistrationRequest,
  EnvelopeDto,
  KeyUploadPayload,
  OneTimePreKeyUploadPayload,
  PreKeyBundleDto,
  PreKeyStatusDto,
  PushTokenRegistration,
  PublicUserDto,
  ReceiptEventDto,
  RegisterResponse,
  UserDto,
} from '@sirdas/shared';
import type { AsyncKeyValueStore, TokenStore } from './types.js';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function createTokenStore(store: AsyncKeyValueStore, key = 'sirdas.tokens'): TokenStore {
  return {
    async load(): Promise<AuthTokens | null> {
      try {
        const raw = await store.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<AuthTokens>;
        if (
          typeof parsed.accessToken === 'string' &&
          typeof parsed.refreshToken === 'string' &&
          typeof parsed.expiresInSec === 'number'
        ) {
          return parsed as AuthTokens;
        }
        return null;
      } catch {
        return null;
      }
    },
    async save(tokens: AuthTokens): Promise<void> {
      await store.setItem(key, JSON.stringify(tokens));
    },
    async clear(): Promise<void> {
      await store.removeItem(key);
    },
  };
}

export interface DeviceIdStore {
  load(): Promise<number | null>;
  save(deviceId: number | null): Promise<void>;
}

/** Bu tarayıcı/cihazın sunucudaki cihaz numarasını kalıcı olarak tutar. */
export function createDeviceIdStore(store: AsyncKeyValueStore, key = 'sirdas.device'): DeviceIdStore {
  return {
    async load(): Promise<number | null> {
      try {
        const raw = await store.getItem(key);
        if (!raw) return null;
        const value = Number(raw);
        return Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
      } catch {
        return null;
      }
    },
    async save(deviceId: number | null): Promise<void> {
      if (deviceId === null) await store.removeItem(key);
      else await store.setItem(key, String(deviceId));
    },
  };
}

export interface ApiClientOptions {
  baseUrl: string;
  tokenStore: TokenStore;
  /** Cihaz numarasını saklamak için; verilmezse cihaz başlığı gönderilmez. */
  deviceStore?: AsyncKeyValueStore;
  fetchImpl?: typeof fetch;
  onAuthExpired?: () => void;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  rawBody?: Uint8Array;
  responseType?: 'json' | 'bytes';
  auth?: boolean;
  retry?: boolean;
}

export interface ApiClient {
  readonly baseUrl: string;
  readonly wsBaseUrl: string;
  loadTokens(): Promise<AuthTokens | null>;
  clearTokens(): Promise<void>;
  getDeviceId(): Promise<number | null>;
  setDeviceId(deviceId: number | null): Promise<void>;
  /** Refresh token'ı döndürür; cihaz bağlıysa yeni token'lar cihaza bağlanır. */
  refreshTokens(): Promise<AuthTokens>;
  register(input: { email: string; password: string; displayName: string }): Promise<RegisterResponse>;
  login(input: { email: string; password: string }): Promise<AuthResponse>;
  verifyEmail(token: string): Promise<AuthResponse>;
  resendVerification(email: string): Promise<{ ok: boolean }>;
  forgotPassword(email: string): Promise<{ ok: boolean }>;
  resetPassword(token: string, newPassword: string): Promise<{ ok: boolean }>;
  logout(): Promise<void>;
  me(): Promise<{ user: UserDto }>;
  listUsers(): Promise<{ users: PublicUserDto[] }>;
  listMyDevices(): Promise<{ devices: DeviceDto[]; currentDeviceId: number | null }>;
  removeDevice(deviceId: number): Promise<{ ok: boolean }>;
  createLinkRequest(input: { id: string; publicKey: string }): Promise<{
    request: { id: string; requesterDeviceId: number; publicKey: string; expiresAt: number };
  }>;
  getLinkRequest(id: string): Promise<{
    request: {
      id: string;
      requesterDeviceId: number;
      publicKey: string;
      packet: string | null;
      expiresAt: number;
    };
  }>;
  uploadLinkPacket(id: string, packet: string): Promise<{ ok: boolean }>;
  deleteLinkRequest(id: string): Promise<{ ok: boolean }>;
  getMyDevice(): Promise<{ device: DeviceDto | null; boundDeviceId?: number | null }>;
  registerDevice(body: DeviceRegistrationRequest): Promise<{ device: DeviceDto }>;
  uploadKeys(payload: KeyUploadPayload): Promise<{ ok: boolean }>;
  listDevices(userId: string): Promise<{ devices: DeviceDto[] }>;
  fetchBundle(userId: string, deviceId: number): Promise<{ bundle: PreKeyBundleDto }>;
  sendMessage(body: {
    recipientUserId: string;
    recipientDeviceId: number;
    clientMessageId: string;
    ciphertext: string;
    attachmentId?: string;
  }): Promise<{ envelope: EnvelopeDto }>;
  uploadAttachment(data: Uint8Array): Promise<{
    attachment: { id: string; sizeBytes: number; sha256: string; createdAt: string };
  }>;
  downloadAttachment(attachmentId: string): Promise<Uint8Array>;
  getPending(): Promise<{ envelopes: EnvelopeDto[] }>;
  markDelivered(envelopeId: string): Promise<void>;
  markRead(envelopeId: string): Promise<void>;
  getReceipts(since: number): Promise<{ events: ReceiptEventDto[] }>;
  getWsTicket(): Promise<{ ticket: string }>;
  registerPushToken(body: PushTokenRegistration): Promise<{ ok: boolean }>;
  unregisterPushToken(): Promise<{ ok: boolean }>;
  getPreKeyStatus(): Promise<PreKeyStatusDto>;
  uploadOneTimePreKeys(payload: OneTimePreKeyUploadPayload): Promise<{
    ok: boolean;
    counts: { ecAdded: number; kemAdded: number };
    status: PreKeyStatusDto;
  }>;
  deleteAccount(password: string): Promise<{ ok: boolean }>;
  /** Parola onayıyla hesap verisi dışa aktarımını döndürür (düz metin mesaj içeriği yoktur). */
  exportAccount(password: string): Promise<{ export: AccountExport }>;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const wsBaseUrl = baseUrl.replace(/^http/, 'ws');
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const tokenStore = options.tokenStore;
  const deviceStore = options.deviceStore ? createDeviceIdStore(options.deviceStore) : null;
  let refreshInFlight: Promise<boolean> | null = null;

  async function loadDeviceId(): Promise<number | null> {
    return deviceStore ? deviceStore.load() : null;
  }

  async function setDeviceId(deviceId: number | null): Promise<void> {
    if (deviceStore) await deviceStore.save(deviceId);
  }

  async function parseError(response: Response): Promise<ApiError> {
    let code = 'REQUEST_FAILED';
    let message = 'İstek işlenemedi.';
    try {
      const body = (await response.json()) as { error?: string; message?: string };
      if (typeof body.error === 'string') code = body.error;
      if (typeof body.message === 'string') message = body.message;
    } catch {
      // gövde JSON değilse genel mesaj kullan
    }
    return new ApiError(response.status, code, message);
  }

  async function requestRefresh(): Promise<AuthTokens> {
    const tokens = await tokenStore.load();
    if (!tokens) throw new ApiError(401, 'UNAUTHORIZED', 'Oturum bulunamadı.');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const deviceId = await loadDeviceId();
    if (deviceId !== null) headers['X-Sirdas-Device'] = String(deviceId);
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ refreshToken: tokens.refreshToken }),
      });
    } catch {
      throw new ApiError(0, 'NETWORK_ERROR', 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.');
    }
    if (!response.ok) {
      const error = await parseError(response);
      if (response.status === 401 || response.status === 400) await tokenStore.clear();
      throw error;
    }
    const body = (await response.json()) as { tokens: AuthTokens };
    await tokenStore.save(body.tokens);
    return body.tokens;
  }

  async function refreshAccessToken(): Promise<boolean> {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
      try {
        await requestRefresh();
        return true;
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 400)) return false;
        throw error;
      }
    })().finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  async function request<T>(path: string, requestOptions: RequestOptions = {}): Promise<T> {
    const useAuth = requestOptions.auth !== false;
    const headers: Record<string, string> = {};
    if (requestOptions.rawBody !== undefined) {
      headers['Content-Type'] = 'application/octet-stream';
    } else if (requestOptions.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const deviceId = await loadDeviceId();
    if (deviceId !== null) headers['X-Sirdas-Device'] = String(deviceId);
    if (useAuth) {
      const tokens = await tokenStore.load();
      if (tokens) headers.Authorization = `Bearer ${tokens.accessToken}`;
    }

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method: requestOptions.method ?? 'GET',
        headers,
        body:
          requestOptions.rawBody !== undefined
            ? (requestOptions.rawBody as unknown as BodyInit)
            : requestOptions.body === undefined
              ? undefined
              : JSON.stringify(requestOptions.body),
      });
    } catch {
      throw new ApiError(0, 'NETWORK_ERROR', 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.');
    }

    if (response.status === 401 && useAuth && requestOptions.retry !== false) {
      let refreshed = false;
      try {
        refreshed = await refreshAccessToken();
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(0, 'NETWORK_ERROR', 'Sunucuya ulaşılamadı.');
      }
      if (refreshed) {
        return request<T>(path, { ...requestOptions, retry: false });
      }
      await tokenStore.clear();
      options.onAuthExpired?.();
      throw new ApiError(401, 'UNAUTHORIZED', 'Oturumunuzun süresi doldu; lütfen yeniden giriş yapın.');
    }

    if (!response.ok) throw await parseError(response);
    if (response.status === 204) return undefined as T;
    if (requestOptions.responseType === 'bytes') {
      return new Uint8Array(await response.arrayBuffer()) as T;
    }
    return (await response.json()) as T;
  }

  async function authenticate(input: { email: string; password: string }): Promise<AuthResponse> {
    return request<AuthResponse>('/api/auth/login', { method: 'POST', body: input, auth: false });
  }

  async function registerRequest(input: {
    email: string;
    password: string;
    displayName: string;
  }): Promise<RegisterResponse> {
    return request<RegisterResponse>('/api/auth/register', { method: 'POST', body: input, auth: false });
  }

  return {
    baseUrl,
    wsBaseUrl,
    loadTokens: () => tokenStore.load(),
    clearTokens: () => tokenStore.clear(),
    getDeviceId: loadDeviceId,
    setDeviceId,
    refreshTokens: requestRefresh,
    async register(input) {
      const result = await registerRequest(input);
      if (result.tokens) await tokenStore.save(result.tokens);
      return result;
    },
    async login(input) {
      const result = await authenticate(input);
      await tokenStore.save(result.tokens);
      return result;
    },
    async verifyEmail(token) {
      const result = await request<AuthResponse>('/api/auth/verify-email', {
        method: 'POST',
        body: { token },
        auth: false,
      });
      await tokenStore.save(result.tokens);
      return result;
    },
    resendVerification: (email) =>
      request('/api/auth/verify-email/resend', { method: 'POST', body: { email }, auth: false }),
    forgotPassword: (email) =>
      request('/api/auth/password/forgot', { method: 'POST', body: { email }, auth: false }),
    async resetPassword(token, newPassword) {
      const result = await request<{ ok: boolean }>('/api/auth/password/reset', {
        method: 'POST',
        body: { token, newPassword },
        auth: false,
      });
      await tokenStore.clear();
      return result;
    },
    async logout() {
      const tokens = await tokenStore.load();
      const refreshToken = tokens?.refreshToken;
      if (refreshToken) {
        try {
          await request<void>('/api/auth/logout', {
            method: 'POST',
            body: { refreshToken },
            auth: false,
          });
        } catch {
          // sunucuya ulaşılamasa bile yerel oturum kapatılır
        }
      }
      await tokenStore.clear();
      await setDeviceId(null);
    },
    me: () => request('/api/me'),
    listUsers: () => request('/api/users'),
    listMyDevices: () => request('/api/devices'),
    removeDevice: (deviceId) =>
      request(`/api/devices/${encodeURIComponent(String(deviceId))}`, { method: 'DELETE' }),
    createLinkRequest: (body) => request('/api/devices/link/requests', { method: 'POST', body }),
    getLinkRequest: (id) => request(`/api/devices/link/requests/${encodeURIComponent(id)}`),
    uploadLinkPacket: (id, packet) =>
      request(`/api/devices/link/requests/${encodeURIComponent(id)}/packet`, {
        method: 'POST',
        body: { packet },
      }),
    deleteLinkRequest: (id) =>
      request(`/api/devices/link/requests/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    getMyDevice: () => request('/api/devices/me'),
    registerDevice: (body) => request('/api/devices/register', { method: 'POST', body }),
    uploadKeys: (payload) => request('/api/devices/me/keys', { method: 'PUT', body: payload }),
    listDevices: (userId) => request(`/api/users/${encodeURIComponent(userId)}/devices`),
    fetchBundle: (userId, deviceId) =>
      request(`/api/users/${encodeURIComponent(userId)}/devices/${deviceId}/bundle`),
    sendMessage: (body) => request('/api/messages', { method: 'POST', body }),
    uploadAttachment: (data) =>
      request('/api/attachments', { method: 'POST', rawBody: data }),
    downloadAttachment: (attachmentId) =>
      request<Uint8Array>(`/api/attachments/${encodeURIComponent(attachmentId)}`, {
        responseType: 'bytes',
      }),
    getPending: () => request('/api/messages/pending'),
    async markDelivered(envelopeId) {
      await request(`/api/messages/${encodeURIComponent(envelopeId)}/delivered`, { method: 'POST' });
    },
    async markRead(envelopeId) {
      await request(`/api/messages/${encodeURIComponent(envelopeId)}/read`, { method: 'POST' });
    },
    getReceipts: (since) => request(`/api/receipts?since=${since}`),
    getWsTicket: () => request('/api/ws-ticket', { method: 'POST' }),
    registerPushToken: (body) => request('/api/devices/me/push-token', { method: 'POST', body }),
    unregisterPushToken: async () => {
      await request('/api/devices/me/push-token', { method: 'DELETE' });
      return { ok: true };
    },
    getPreKeyStatus: () => request('/api/devices/me/prekeys'),
    uploadOneTimePreKeys: (payload) =>
      request('/api/devices/me/one-time-prekeys', { method: 'POST', body: payload }),
    async deleteAccount(password) {
      const result = await request<{ ok: boolean }>('/api/account/delete', {
        method: 'POST',
        body: { password },
      });
      await tokenStore.clear();
      await setDeviceId(null);
      return result;
    },
    exportAccount: (password) =>
      request<{ export: AccountExport }>('/api/account/export', {
        method: 'POST',
        body: { password },
      }),
  };
}
