import type { Ciphertext } from '@open-e2ee/signal-protocol-sdk';
import type { CompositeIdentityV1 } from '@open-e2ee/signal-protocol-sdk/keys';
import type {
  DeviceDto,
  EnvelopeDto,
  LocalAttachment,
  LocalMessage,
  PublicUserDto,
  ReceiptEventDto,
  WsServerEvent,
} from '@sirdas/shared';
import { MAX_ATTACHMENT_BYTES, MAX_TEXT_LENGTH } from '@sirdas/shared';
import { asPreKeyBundle } from '@sirdas/e2ee';
import { ApiError, type ApiClient } from './api.js';
import {
  decryptAttachment,
  encryptAttachment,
  sanitizeAttachmentMime,
  sanitizeAttachmentName,
} from './attachments.js';
import { PreKeyMaintainer } from './prekeys.js';
import {
  PeerSecurityTracker,
  localCompositeIdentity,
  type PeerSecurityState,
  type SafetyNumberDto,
} from './security.js';
import type { SignalSession, SignalSessionManager } from './signal.js';
import type { MediaStore, MessageStore, SocketLike } from './types.js';
import { randomUuidV4 } from './uuid.js';

export type ConnectionState = 'connecting' | 'online' | 'reconnecting' | 'offline' | 'stopped';

export interface EngineState {
  connection: ConnectionState;
  fatalError: string | null;
  notice: string | null;
  users: PublicUserDto[];
  messages: LocalMessage[];
  activePeerId: string | null;
  /** Kişi başına güvenlik numarası doğrulama/değişim durumu. */
  peerSecurity: Record<string, PeerSecurityState>;
}

export interface MessengerDependencies {
  userId: string;
  api: ApiClient;
  signal: SignalSessionManager;
  messageStore: MessageStore;
  mediaStore: MediaStore;
  wsBaseUrl: string;
  createSocket: (url: string) => SocketLike;
  isVisible: () => boolean;
  /** Görünürlük değişince listener'ı çağırır; aboneliği kaldıran işlevi döndürür. */
  subscribeVisibility: (listener: () => void) => () => void;
  generateId?: () => string;
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

// Uçtan uca şifreli düz metnin iç çerçevesi. Sunucu bunu hiç görmez; eski
// istemcilerden kalan düz metinler çerçeve öneki taşımadığı için metin sayılır.
const FRAME_PREFIX = 'sirdas-frame:v1:';

/** Uçtan uca şifreli çerçevede taşınan ek üst verisi (anahtar dahil, sunucu görmez). */
interface WireAttachment {
  i: string;
  k: string;
  n: string;
  nm: string;
  mt: string;
  sz: number;
  h: string;
}

type MessageFrame =
  | { t: 'text'; b: string }
  | { t: 'sync'; p: string; b: string }
  | { t: 'attachment'; a: WireAttachment; b: string }
  | { t: 'sync-attachment'; p: string; a: WireAttachment; b: string };

type DecodedFrame =
  | { kind: 'text'; body: string }
  | { kind: 'sync'; peerId: string; body: string }
  | { kind: 'attachment'; attachment: LocalAttachment; body: string }
  | { kind: 'sync-attachment'; peerId: string; attachment: LocalAttachment; body: string };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function encodeFrame(frame: MessageFrame): string {
  return FRAME_PREFIX + JSON.stringify(frame);
}

function wireFromAttachment(attachment: LocalAttachment): WireAttachment {
  return {
    i: attachment.id,
    k: attachment.key,
    n: attachment.iv,
    nm: attachment.name,
    mt: attachment.mime,
    sz: attachment.size,
    h: attachment.sha256,
  };
}

function attachmentFromWire(wire: unknown): LocalAttachment {
  const value = wire as Partial<WireAttachment> | null;
  if (
    !value ||
    typeof value.i !== 'string' ||
    !UUID_PATTERN.test(value.i) ||
    typeof value.k !== 'string' ||
    typeof value.n !== 'string' ||
    typeof value.h !== 'string' ||
    typeof value.nm !== 'string' ||
    typeof value.mt !== 'string' ||
    typeof value.sz !== 'number' ||
    !Number.isFinite(value.sz) ||
    value.sz <= 0 ||
    value.sz > MAX_ATTACHMENT_BYTES
  ) {
    throw new Error('Geçersiz ek çerçevesi.');
  }
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(value.k) || !/^[A-Za-z0-9_-]{10,40}$/.test(value.n)) {
    throw new Error('Geçersiz ek anahtarı.');
  }
  if (!/^[0-9a-f]{64}$/i.test(value.h)) throw new Error('Geçersiz ek özeti.');
  return {
    id: value.i,
    name: sanitizeAttachmentName(value.nm),
    mime: sanitizeAttachmentMime(value.mt),
    size: value.sz,
    key: value.k,
    iv: value.n,
    sha256: value.h,
    state: 'remote',
  };
}

function decodeFrame(plaintext: string): DecodedFrame {
  if (!plaintext.startsWith(FRAME_PREFIX)) return { kind: 'text', body: plaintext };
  let parsed: { t?: unknown; p?: unknown; b?: unknown; a?: unknown };
  try {
    parsed = JSON.parse(plaintext.slice(FRAME_PREFIX.length)) as typeof parsed;
  } catch {
    return { kind: 'text', body: plaintext };
  }
  if (parsed.t === 'sync' && typeof parsed.p === 'string' && typeof parsed.b === 'string') {
    return { kind: 'sync', peerId: parsed.p, body: parsed.b };
  }
  if (parsed.t === 'text' && typeof parsed.b === 'string') {
    return { kind: 'text', body: parsed.b };
  }
  if (parsed.t === 'attachment' && typeof parsed.b === 'string') {
    return { kind: 'attachment', attachment: attachmentFromWire(parsed.a), body: parsed.b };
  }
  if (parsed.t === 'sync-attachment' && typeof parsed.p === 'string' && typeof parsed.b === 'string') {
    return {
      kind: 'sync-attachment',
      peerId: parsed.p,
      attachment: attachmentFromWire(parsed.a),
      body: parsed.b,
    };
  }
  return { kind: 'text', body: plaintext };
}

/**
 * Platformdan bağımsız mesajlaşma motoru.
 *
 * - Düz metin yalnızca cihazdaki `MessageStore` içinde tutulur.
 * - Sunucuya yalnızca SDK'nın ürettiği opak şifreli metin gider.
 * - Giden her mesaj hedef cihazın Sinyal oturumuyla şifrelenir; gelen her
 *   zarf SDK ile çözülür.
 * - Teslim/okundu makbuzları sunucudan `seq` tabanlı yakalanır.
 */
export class MessengerEngine {
  private state: EngineState = {
    connection: 'connecting',
    fatalError: null,
    notice: null,
    users: [],
    messages: [],
    activePeerId: null,
    peerSecurity: {},
  };
  private readonly listeners = new Set<() => void>();
  private readonly messages = new Map<string, LocalMessage>();
  private readonly processing = new Set<string>();
  private readonly hydrating = new Set<string>();
  private readonly peerQueues = new Map<string, Promise<void>>();
  private session: SignalSession | null = null;
  private ws: SocketLike | null = null;
  private stopped = false;
  private started = false;
  private backoffMs = 1000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private contactsTimer: ReturnType<typeof setInterval> | null = null;
  private syncInFlight: Promise<void> | null = null;
  private unsubscribeVisibility: (() => void) | null = null;
  private lastReceiptSeq = 0;
  private currentDeviceId: number | null = null;
  private readonly preKeyMaintainer: PreKeyMaintainer;
  private readonly security: PeerSecurityTracker;

  private readonly onVisibility = (): void => {
    if (this.deps.isVisible() && this.state.activePeerId) {
      void this.markConversationRead(this.state.activePeerId);
    }
  };

  constructor(private readonly deps: MessengerDependencies) {
    this.preKeyMaintainer = new PreKeyMaintainer({ api: deps.api, signal: deps.signal });
    this.security = new PeerSecurityTracker({
      userId: deps.userId,
      api: deps.api,
      messageStore: deps.messageStore,
    });
  }

  get userId(): string {
    return this.deps.userId;
  }

  getState(): EngineState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private publish(patch: Partial<EngineState> = {}): void {
    this.state = {
      ...this.state,
      ...patch,
      messages: [...this.messages.values()].sort((a, b) =>
        a.createdAt === b.createdAt ? a.key.localeCompare(b.key) : a.createdAt.localeCompare(b.createdAt),
      ),
    };
    for (const listener of [...this.listeners]) listener();
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    const session = this.deps.signal.getSession();
    if (!session || session.userId !== this.deps.userId) {
      throw new Error('Uçtan uca şifreleme oturumu hazır değil.');
    }
    this.session = session;
    this.currentDeviceId = await this.deps.api.getDeviceId();

    const [{ users }, storedMessages, lastSeq, peerSecurity] = await Promise.all([
      this.deps.api.listUsers(),
      this.deps.messageStore.loadMessages(),
      this.deps.messageStore.getMeta<number>('lastReceiptSeq'),
      this.security.state(),
    ]);
    this.messages.clear();
    for (const message of storedMessages) this.messages.set(message.key, message);
    this.lastReceiptSeq = typeof lastSeq === 'number' ? lastSeq : 0;

    this.unsubscribeVisibility = this.deps.subscribeVisibility(this.onVisibility);
    this.publish({ users, connection: 'connecting', peerSecurity });
    void this.maintainPreKeys();
    void this.hydratePendingAttachments();
    await this.connect();
    this.contactsTimer = setInterval(() => {
      if (this.deps.isVisible()) void this.refreshContacts();
    }, 30_000);
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribeVisibility?.();
    this.unsubscribeVisibility = null;
    if (this.contactsTimer !== null) {
      clearInterval(this.contactsTimer);
      this.contactsTimer = null;
    }
    this.closeSocket();
    this.publish({ connection: 'stopped' });
  }

  private closeSocket(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onclose = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onopen = null;
      try {
        socket.close();
      } catch {
        // yoksay
      }
    }
  }

  private fatal(message: string): void {
    this.publish({ fatalError: message, connection: 'offline' });
    this.closeSocket();
  }

  private async connect(): Promise<void> {
    if (this.stopped || this.state.fatalError) return;
    this.publish({ connection: this.state.connection === 'connecting' ? 'connecting' : 'reconnecting' });
    try {
      const { ticket } = await this.deps.api.getWsTicket();
      if (this.stopped || this.state.fatalError) return;
      const socket = this.deps.createSocket(
        `${this.deps.wsBaseUrl}/ws?ticket=${encodeURIComponent(ticket)}`,
      );
      this.ws = socket;
      socket.onopen = () => {
        if (this.ws === socket) this.publish({ connection: 'reconnecting' });
      };
      socket.onmessage = (event) => {
        if (this.ws !== socket) return;
        void this.handleWsEvent(String(event.data));
      };
      socket.onclose = (event) => {
        if (this.ws !== socket) return;
        this.ws = null;
        if (this.stopped || this.state.fatalError) return;
        if (event.code === 4001) {
          this.fatal('Bu cihaz hesabınızdan kaldırıldı. Burada sohbet etmek için yeniden giriş yapın.');
          return;
        }
        if (event.code === 4002) {
          this.fatal('Bu hesap silindi.');
          return;
        }
        this.scheduleReconnect();
      };
      socket.onerror = () => {
        // onclose yeniden bağlanmayı yönetir
      };
    } catch (error) {
      if (this.stopped || this.state.fatalError) return;
      if (error instanceof ApiError && error.code === 'DEVICE_REPLACED') {
        this.fatal('Bu cihaz artık etkin değil; lütfen yeniden giriş yapın.');
        return;
      }
      if (error instanceof ApiError && error.code === 'UNAUTHORIZED') {
        this.fatal('Oturumunuzun süresi doldu; lütfen yeniden giriş yapın.');
        return;
      }
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.state.fatalError || this.reconnectTimer !== null) return;
    this.publish({ connection: 'reconnecting' });
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 15_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private async handleWsEvent(raw: string): Promise<void> {
    let event: WsServerEvent;
    try {
      event = JSON.parse(raw) as WsServerEvent;
    } catch {
      return;
    }
    switch (event.type) {
      case 'ready':
        this.backoffMs = 1000;
        this.publish({ connection: 'online' });
        await this.sync();
        void this.refreshContacts();
        void this.maintainPreKeys();
        break;
      case 'message':
        await this.processIncoming(event.envelope);
        break;
      case 'receipt':
        await this.applyReceipt(event.event);
        break;
      case 'device_replaced':
        this.fatal('Bu cihaz hesabınızdan kaldırıldı. Burada sohbet etmek için yeniden giriş yapın.');
        break;
      case 'account_deleted':
        this.fatal('Bu hesap silindi.');
        break;
      default:
        break;
    }
  }

  private async sync(): Promise<void> {
    if (this.syncInFlight) return this.syncInFlight;
    this.syncInFlight = (async () => {
      const { envelopes } = await this.deps.api.getPending();
      for (const envelope of envelopes) await this.processIncoming(envelope);
      const { events } = await this.deps.api.getReceipts(this.lastReceiptSeq);
      for (const event of events) await this.applyReceipt(event);
    })()
      .catch((error) => {
        this.setNotice(errorText(error, 'Senkronizasyon tamamlanamadı; bağlantı yenilenecek.'));
      })
      .finally(() => {
        this.syncInFlight = null;
      });
    return this.syncInFlight;
  }

  async refreshContacts(): Promise<void> {
    try {
      const { users } = await this.deps.api.listUsers();
      this.publish({ users });
    } catch {
      // sonraki turda yeniden denenir
    }
  }

  private async localIdentity(): Promise<CompositeIdentityV1> {
    const session = this.session;
    if (!session) throw new Error('Uçtan uca şifreleme oturumu yok.');
    return localCompositeIdentity(session.storage);
  }

  private peerDisplayName(peerId: string): string {
    return this.state.users.find((user) => user.id === peerId)?.displayName ?? 'Karşı taraf';
  }

  private async publishSecurity(): Promise<void> {
    this.publish({ peerSecurity: await this.security.state() });
  }

  private securityNotice(peerId: string): string {
    return `${this.peerDisplayName(peerId)} için güvenlik numarası değişti. Sohbeti sürdürmeden önce yeni numarayı doğrulayın.`;
  }

  /** Alıcının hesap kimliğini gözlemler; bilinmeyen/ değişmiş kimliği kaydeder ve uyarı yayınlar. */
  private async observePeerDevices(peerId: string, devices: DeviceDto[]): Promise<void> {
    if (peerId === this.deps.userId) return;
    const remote = devices.find((device) => device.identity !== null && device.registrationId !== null);
    if (!remote) return;
    try {
      const changed = await this.security.observe(
        peerId,
        remote.identity as CompositeIdentityV1,
        await this.localIdentity(),
      );
      await this.publishSecurity();
      if (changed) {
        await this.acceptPeerIdentityRotation(peerId);
        this.setNotice(this.securityNotice(peerId));
      }
    } catch {
      // güvenlik gözlemi mesajlaşmayı engellemez
    }
  }

  /**
   * SDK kişi kimliğini sabitler (pinler); değişen kimlikle yeni oturum açmak
   * için açık kabul gerekir. Kimlik değişimi algılandığında yeni kimlik kabul
   * edilir, eski oturumlar silinir; kullanıcıya güvenlik numarası değişti
   * uyarısı gösterilir ve doğrulama durumu düşer. (TOFU + belirgin uyarı.)
   */
  private async acceptPeerIdentityRotation(peerId: string): Promise<void> {
    if (peerId === this.deps.userId) return;
    const session = this.session;
    if (!session) return;
    try {
      const { devices } = await this.deps.api.listDevices(peerId);
      const storage = session.storage as unknown as {
        acceptContactIdentityRotation?: (
          address: { userId: string; deviceId: number },
          identity: CompositeIdentityV1,
          identityType?: 'aci',
        ) => Promise<unknown>;
      };
      if (typeof storage.acceptContactIdentityRotation !== 'function') return;
      for (const device of devices) {
        if (device.identity === null || device.registrationId === null) continue;
        try {
          await storage.acceptContactIdentityRotation(
            { userId: peerId, deviceId: device.deviceId },
            device.identity as CompositeIdentityV1,
            'aci',
          );
        } catch {
          // cihaz bazında kabul başarısız olsa da diğer cihazlar denenir
        }
      }
    } catch {
      // ağ hatası: sonraki denemede yeniden kabul edilir
    }
  }

  /** Sunucudaki güncel kimlikle güvenlik numarasını karşılaştırır; değiştiyse uyarı verir. */
  private async detectPeerIdentityChange(peerId: string): Promise<boolean> {
    if (peerId === this.deps.userId) return false;
    try {
      const info = await this.security.safetyNumber(peerId, await this.localIdentity());
      await this.publishSecurity();
      if (info.changed) {
        await this.acceptPeerIdentityRotation(peerId);
        this.setNotice(this.securityNotice(peerId));
        return true;
      }
    } catch {
      // ağ hatası veya henüz yayınlanmamış kimlik
    }
    return false;
  }

  /** İlk kez mesaj alınan kişinin kimliğini bilinen olarak kaydeder. */
  private async seedPeerSecurity(peerId: string): Promise<void> {
    if (peerId === this.deps.userId) return;
    try {
      if (await this.security.known(peerId)) return;
      await this.detectPeerIdentityChange(peerId);
    } catch {
      // yoksay
    }
  }

  /** Kişinin güncel güvenlik numarasını hesaplar ve doğrulama durumunu günceller. */
  async getSafetyNumber(peerId: string): Promise<SafetyNumberDto> {
    const info = await this.security.safetyNumber(peerId, await this.localIdentity());
    await this.publishSecurity();
    if (info.changed) await this.acceptPeerIdentityRotation(peerId);
    return info;
  }

  /** Kullanıcı güncel numarayı doğruladı; değişiklik uyarısı kalkar. */
  async verifyPeer(peerId: string): Promise<SafetyNumberDto> {
    await this.acceptPeerIdentityRotation(peerId);
    const info = await this.security.verify(peerId, await this.localIdentity());
    await this.publishSecurity();
    if (this.state.notice?.includes('güvenlik numarası')) this.clearNotice();
    return info;
  }

  async unverifyPeer(peerId: string): Promise<SafetyNumberDto> {
    const info = await this.security.unverify(peerId, await this.localIdentity());
    await this.publishSecurity();
    return info;
  }

  /** Düşük prekey stoğunu arka planda tamamlar; hata mesajlaşmayı etkilemez. */
  private async maintainPreKeys(): Promise<void> {
    try {
      await this.preKeyMaintainer.ensure();
    } catch {
      // Bir sonraki bağlantı/gelen mesajda yeniden denenir.
    }
  }

  /**
   * Push bildirimi veya uygulamaya dönüş gibi bir tetikleyiciyle bekleyen
   * zarfları ve makbuzları hemen senkronize eder.
   */
  async syncNow(): Promise<void> {
    if (!this.started || this.stopped) return;
    await this.sync();
  }

  setActivePeer(peerId: string | null): void {
    this.publish({ activePeerId: peerId });
    if (peerId && this.deps.isVisible()) {
      void this.markConversationRead(peerId);
    }
  }

  clearNotice(): void {
    if (this.state.notice !== null) this.publish({ notice: null });
  }

  private setNotice(notice: string): void {
    this.publish({ notice });
  }

  async sendText(peerId: string, rawText: string): Promise<void> {
    const text = rawText.trim();
    if (!text) return;
    if (text.length > MAX_TEXT_LENGTH) {
      throw new Error(`Mesaj en fazla ${MAX_TEXT_LENGTH} karakter olabilir.`);
    }
    const clientMessageId = this.deps.generateId?.() ?? randomUuidV4();
    const message: LocalMessage = {
      key: `${peerId}|out|${clientMessageId}`,
      conversationId: peerId,
      clientMessageId,
      direction: 'out',
      body: text,
      createdAt: new Date().toISOString(),
      status: 'sending',
      serverId: null,
      senderDeviceId: this.currentDeviceId ?? 1,
    };
    this.messages.set(message.key, message);
    await this.deps.messageStore.putMessage(message);
    this.publish();
    try {
      await this.deliver(message);
    } catch (error) {
      this.setNotice(errorText(error, 'Mesaj gönderilemedi.'));
      throw error;
    }
  }

  async retryMessage(key: string): Promise<void> {
    const message = this.messages.get(key);
    if (!message || message.direction !== 'out') return;
    message.status = 'sending';
    await this.deps.messageStore.putMessage(message);
    this.publish();
    try {
      await this.deliver(message);
    } catch (error) {
      this.setNotice(errorText(error, 'Mesaj yeniden gönderilemedi.'));
    }
  }

  /**
   * Şifreli ek gönderir: dosya cihazda AES-256-GCM ile şifrelenir, opak blob
   * sunucuya yüklenir; anahtar ve metadata uçtan uca şifreli mesajla gider.
   */
  async sendAttachment(
    peerId: string,
    input: { name: string; mime: string; data: Uint8Array; caption?: string },
  ): Promise<void> {
    const caption = (input.caption ?? '').trim();
    if (caption.length > MAX_TEXT_LENGTH) {
      throw new Error(`Mesaj en fazla ${MAX_TEXT_LENGTH} karakter olabilir.`);
    }
    let prepared: ReturnType<typeof encryptAttachment>;
    try {
      prepared = encryptAttachment({ name: input.name, mime: input.mime, data: input.data });
    } catch (error) {
      this.setNotice(errorText(error, 'Dosya eklenemedi.'));
      throw error;
    }
    let uploaded: Awaited<ReturnType<ApiClient['uploadAttachment']>>;
    try {
      uploaded = await this.deps.api.uploadAttachment(prepared.ciphertext);
    } catch (error) {
      this.setNotice(errorText(error, 'Dosya yüklenemedi.'));
      throw error;
    }
    const clientMessageId = this.deps.generateId?.() ?? randomUuidV4();
    const attachment: LocalAttachment = {
      id: uploaded.attachment.id,
      name: prepared.meta.name,
      mime: prepared.meta.mime,
      size: prepared.meta.size,
      key: prepared.meta.key,
      iv: prepared.meta.iv,
      sha256: prepared.meta.sha256,
      state: 'ready',
    };
    const message: LocalMessage = {
      key: `${peerId}|out|${clientMessageId}`,
      conversationId: peerId,
      clientMessageId,
      direction: 'out',
      body: caption,
      createdAt: new Date().toISOString(),
      status: 'sending',
      serverId: null,
      senderDeviceId: this.currentDeviceId ?? 1,
      attachment,
    };
    try {
      await this.deps.mediaStore.put(attachment.id, input.data);
    } catch {
      // yerel medya yazılamasa bile gönderim denenir; alıcı yine indirebilir
    }
    this.messages.set(message.key, message);
    await this.deps.messageStore.putMessage(message);
    this.publish();
    try {
      await this.deliver(message);
    } catch (error) {
      this.setNotice(errorText(error, 'Dosya mesajı gönderilemedi.'));
      throw error;
    }
  }

  private frameForMessage(message: LocalMessage, sync: boolean): MessageFrame {
    if (message.attachment) {
      const wire = wireFromAttachment(message.attachment);
      return sync
        ? { t: 'sync-attachment', p: message.conversationId, a: wire, b: message.body }
        : { t: 'attachment', a: wire, b: message.body };
    }
    return sync
      ? { t: 'sync', p: message.conversationId, b: message.body }
      : { t: 'text', b: message.body };
  }

  private async hydratePendingAttachments(): Promise<void> {
    for (const message of [...this.messages.values()]) {
      if (message.attachment?.state === 'remote') void this.hydrateAttachment(message.key);
    }
  }

  /** Uzak ek blob'unu indirir, çözer, bütünlüğünü doğrular ve cihaz deposuna yazar. */
  private async hydrateAttachment(messageKey: string): Promise<void> {
    const message = this.messages.get(messageKey);
    const attachment = message?.attachment;
    if (!message || !attachment || attachment.state === 'ready' || this.hydrating.has(messageKey)) {
      return;
    }
    this.hydrating.add(messageKey);
    try {
      const ciphertext = await this.deps.api.downloadAttachment(attachment.id);
      const data = decryptAttachment({ ciphertext, meta: attachment });
      await this.deps.mediaStore.put(attachment.id, data);
      if (message.attachment?.id === attachment.id) {
        message.attachment.state = 'ready';
        await this.deps.messageStore.putMessage(message);
        this.publish();
      }
    } catch {
      if (message.attachment?.id === attachment.id) {
        message.attachment.state = 'failed';
        await this.deps.messageStore.putMessage(message);
        this.publish();
      }
    } finally {
      this.hydrating.delete(messageKey);
    }
  }

  /** Başarısız/uzak kalan eki yeniden indirmeyi dener. */
  async retryAttachment(messageKey: string): Promise<void> {
    const message = this.messages.get(messageKey);
    if (!message?.attachment || message.attachment.state === 'ready') return;
    message.attachment.state = 'remote';
    await this.deps.messageStore.putMessage(message);
    this.publish();
    await this.hydrateAttachment(messageKey);
  }

  /** Yerel olarak hazır ekin düz metin baytlarını döndürür (arayüz önizleme/indirme için). */
  async loadAttachmentData(messageKey: string): Promise<Uint8Array | null> {
    const attachment = this.messages.get(messageKey)?.attachment;
    if (!attachment || attachment.state !== 'ready') return null;
    return this.deps.mediaStore.get(attachment.id);
  }

  private async deliver(message: LocalMessage): Promise<void> {
    await this.enqueueForPeer(message.conversationId, async () => {
      const session = this.session;
      if (!session) throw new Error('Uçtan uca şifreleme oturumu yok.');
      const devices = await this.recipientDevices(message.conversationId);
      if (devices.length === 0) {
        throw new Error('Alıcının etkin bir cihazı yok. Karşı tarafın uygulamaya giriş yapması gerekiyor.');
      }
      await this.observePeerDevices(message.conversationId, devices);
      // Alıcının her etkin cihazına ayrı zarf: her cihaz kendi Sinyal
      // oturumuyla şifrelenir. Bir cihazın hatası diğerlerini engellemez.
      let firstEnvelopeId: string | null = null;
      let lastError: unknown = null;
      let sentCount = 0;
      for (const device of devices) {
        try {
          const address = await this.ensureSession(message.conversationId, device);
          const ciphertext = await session.client.encryptMessage(
            address,
            encodeFrame(this.frameForMessage(message, false)),
          );
          const { envelope } = await this.deps.api.sendMessage({
            recipientUserId: message.conversationId,
            recipientDeviceId: device.deviceId,
            clientMessageId: message.clientMessageId,
            ciphertext,
            attachmentId: message.attachment?.id,
          });
          if (firstEnvelopeId === null) firstEnvelopeId = envelope.id;
          sentCount += 1;
        } catch (error) {
          lastError = error;
        }
      }
      if (sentCount === 0) {
        throw lastError instanceof Error ? lastError : new Error('Mesaj hiçbir cihaza gönderilemedi.');
      }
      const current = this.messages.get(message.key);
      if (current) {
        if (firstEnvelopeId !== null && current.serverId === null) current.serverId = firstEnvelopeId;
        if (current.status === 'sending' || current.status === 'failed') current.status = 'sent';
        await this.deps.messageStore.putMessage(current);
        this.publish();
      }
      // Gönderenin diğer cihazlarına şifreli kopya (en iyi çaba).
      await this.syncToOwnDevices(message);
    });
  }

  private async recipientDevices(peerId: string): Promise<DeviceDto[]> {
    const { devices } = await this.deps.api.listDevices(peerId);
    return devices.filter((device) => device.registrationId !== null && device.identity !== null);
  }

  /** Gönderilen mesajın kopyasını kullanıcının diğer cihazlarına şifreli olarak iletir. */
  private async syncToOwnDevices(message: LocalMessage): Promise<void> {
    const session = this.session;
    if (!session) return;
    const selfId = this.deps.userId;
    let ownDevices: DeviceDto[];
    try {
      ownDevices = (await this.recipientDevices(selfId)).filter(
        (device) => device.deviceId !== this.currentDeviceId,
      );
    } catch {
      return;
    }
    for (const device of ownDevices) {
      try {
        const address = await this.ensureSession(selfId, device);
        const ciphertext = await session.client.encryptMessage(
          address,
          encodeFrame(this.frameForMessage(message, true)),
        );
        await this.deps.api.sendMessage({
          recipientUserId: selfId,
          recipientDeviceId: device.deviceId,
          clientMessageId: message.clientMessageId,
          ciphertext,
          attachmentId: message.attachment?.id,
        });
      } catch {
        // Kopya en iyi çabadır; asıl teslim etkilenmez.
      }
    }
  }

  private enqueueForPeer<T>(peerId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.peerQueues.get(peerId) ?? Promise.resolve();
    const run = previous.then(task, task);
    this.peerQueues.set(
      peerId,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  private async ensureSession(peerId: string, device: DeviceDto) {
    const session = this.session;
    if (!session) throw new Error('Uçtan uca şifreleme oturumu yok.');
    const address = { userId: peerId, deviceId: device.deviceId };
    const fingerprint = JSON.stringify(device.identity);
    const metaKey = `identity:${peerId}:${device.deviceId}`;
    const knownFingerprint = await this.deps.messageStore.getMeta<string>(metaKey);
    const hasSession = await session.client.hasSession(address);
    if (hasSession) {
      // Gelen bir prekey mesajı oturumu zaten kurmuş olabilir; gereksiz yeni
      // el sıkışma başlatmadan mevcut oturumu kullan.
      if (knownFingerprint === null) {
        await this.deps.messageStore.setMeta(metaKey, fingerprint);
        return address;
      }
      if (knownFingerprint === fingerprint) return address;
      await this.detectPeerIdentityChange(peerId);
      await session.client.deleteSession(address);
    }
    const { bundle } = await this.deps.api.fetchBundle(peerId, device.deviceId);
    await session.client.establishSession(address, asPreKeyBundle(bundle));
    await this.deps.messageStore.setMeta(metaKey, fingerprint);
    return address;
  }

  private async processIncoming(envelope: EnvelopeDto): Promise<void> {
    if (envelope.recipientUserId !== this.deps.userId) return;
    if (this.processing.has(envelope.id)) return;
    this.processing.add(envelope.id);
    try {
      const key = `${envelope.senderUserId}|in|${envelope.clientMessageId}`;
      if (this.messages.has(key)) {
        await this.safeMarkDelivered(envelope.id);
        if (this.state.activePeerId === envelope.senderUserId && this.deps.isVisible()) {
          await this.markConversationRead(envelope.senderUserId);
        }
        return;
      }
      const session = this.session;
      if (!session) throw new Error('Uçtan uca şifreleme oturumu yok.');
      const senderAddress = { userId: envelope.senderUserId, deviceId: envelope.senderDeviceId };
      let plaintext: string | null = null;
      let decryptError: unknown = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          plaintext = await session.client.decryptMessage(
            senderAddress,
            envelope.ciphertext as Ciphertext,
          );
          break;
        } catch (error) {
          decryptError = error;
          // Kimlik değişmiş olabilir: güncel kimliği kabul edip bir kez daha dene.
          if (attempt === 0 && envelope.senderUserId !== this.deps.userId) {
            const changed = await this.detectPeerIdentityChange(envelope.senderUserId);
            if (changed) continue;
          }
          throw error;
        }
      }
      if (plaintext === null) {
        throw decryptError instanceof Error ? decryptError : new Error('Mesaj çözülemedi.');
      }
      const decoded = decodeFrame(plaintext);
      if (decoded.kind === 'sync') {
        // Yalnızca kullanıcının kendi diğer cihazından gelen senkron kopyası.
        if (envelope.senderUserId !== this.deps.userId || decoded.peerId === this.deps.userId) {
          await this.safeMarkDelivered(envelope.id);
          return;
        }
        const outKey = `${decoded.peerId}|out|${envelope.clientMessageId}`;
        const existingCopy = this.messages.get(outKey);
        if (existingCopy) {
          if (existingCopy.serverId === null) {
            existingCopy.serverId = envelope.id;
            await this.deps.messageStore.putMessage(existingCopy);
            this.publish();
          }
          await this.safeMarkDelivered(envelope.id);
          return;
        }
        const copy: LocalMessage = {
          key: outKey,
          conversationId: decoded.peerId,
          clientMessageId: envelope.clientMessageId,
          direction: 'out',
          body: decoded.body,
          createdAt: envelope.createdAt,
          status: 'sent',
          serverId: envelope.id,
          senderDeviceId: envelope.senderDeviceId,
        };
        this.messages.set(outKey, copy);
        await this.deps.messageStore.putMessage(copy);
        this.publish();
        await this.safeMarkDelivered(envelope.id);
        return;
      }
      if (decoded.kind === 'sync-attachment') {
        // Gönderenin başka bir cihazından gelen ekli mesajın kopyası.
        if (envelope.senderUserId !== this.deps.userId || decoded.peerId === this.deps.userId) {
          await this.safeMarkDelivered(envelope.id);
          return;
        }
        const outKey = `${decoded.peerId}|out|${envelope.clientMessageId}`;
        const existingCopy = this.messages.get(outKey);
        if (existingCopy) {
          if (existingCopy.serverId === null) {
            existingCopy.serverId = envelope.id;
            await this.deps.messageStore.putMessage(existingCopy);
            this.publish();
          }
          await this.safeMarkDelivered(envelope.id);
          return;
        }
        const copy: LocalMessage = {
          key: outKey,
          conversationId: decoded.peerId,
          clientMessageId: envelope.clientMessageId,
          direction: 'out',
          body: decoded.body,
          createdAt: envelope.createdAt,
          status: 'sent',
          serverId: envelope.id,
          senderDeviceId: envelope.senderDeviceId,
          attachment: decoded.attachment,
        };
        this.messages.set(outKey, copy);
        await this.deps.messageStore.putMessage(copy);
        this.publish();
        await this.safeMarkDelivered(envelope.id);
        void this.hydrateAttachment(outKey);
        return;
      }
      // Kendi cihazından gelen metin çerçevesi beklenmez.
      if (envelope.senderUserId === this.deps.userId) {
        await this.safeMarkDelivered(envelope.id);
        return;
      }
      const message: LocalMessage = {
        key,
        conversationId: envelope.senderUserId,
        clientMessageId: envelope.clientMessageId,
        direction: 'in',
        body: decoded.body,
        createdAt: envelope.createdAt,
        status: 'delivered',
        serverId: envelope.id,
        senderDeviceId: envelope.senderDeviceId,
        attachment: decoded.kind === 'attachment' ? decoded.attachment : null,
      };
      this.messages.set(key, message);
      await this.deps.messageStore.putMessage(message);
      this.publish();
      void this.seedPeerSecurity(envelope.senderUserId);
      if (decoded.kind === 'attachment') void this.hydrateAttachment(key);
      await this.safeMarkDelivered(envelope.id);
      void this.maintainPreKeys();
      if (this.state.activePeerId === envelope.senderUserId && this.deps.isVisible()) {
        await this.markConversationRead(envelope.senderUserId);
      }
    } catch (error) {
      if (envelope.senderUserId !== this.deps.userId) {
        const identityChanged = await this.detectPeerIdentityChange(envelope.senderUserId);
        if (identityChanged) return;
      }
      if (error instanceof ApiError && error.code === 'NETWORK_ERROR') {
        this.setNotice('Bağlantı sorunu: gelen mesaj alınamadı, yeniden denenecek.');
      } else {
        this.setNotice('Bir mesaj çözülemedi. Karşı tarafın oturumu yenilemesi gerekebilir.');
      }
    } finally {
      this.processing.delete(envelope.id);
    }
  }

  private async safeMarkDelivered(envelopeId: string): Promise<void> {
    try {
      await this.deps.api.markDelivered(envelopeId);
    } catch {
      // yeniden bağlanınca bekleyen kuyruk tekrar işlenir
    }
  }

  async markConversationRead(peerId: string): Promise<void> {
    const unread = [...this.messages.values()].filter(
      (message) =>
        message.direction === 'in' && message.conversationId === peerId && message.status !== 'read',
    );
    if (unread.length === 0) return;
    for (const message of unread) {
      message.status = 'read';
      await this.deps.messageStore.putMessage(message);
      if (message.serverId) {
        try {
          await this.deps.api.markRead(message.serverId);
        } catch {
          // makbuz iletilemediyse yerel olarak okunmuş kalır
        }
      }
    }
    this.publish();
  }

  private async applyReceipt(event: ReceiptEventDto): Promise<void> {
    if (event.seq > this.lastReceiptSeq) {
      this.lastReceiptSeq = event.seq;
      await this.deps.messageStore.setMeta('lastReceiptSeq', event.seq);
    }
    const outgoing = [...this.messages.values()].filter(
      (message) => message.direction === 'out' && message.clientMessageId === event.clientMessageId,
    );
    let changed = false;
    for (const message of outgoing) {
      const nextStatus: LocalMessage['status'] =
        event.status === 'read' ? 'read' : message.status === 'read' ? 'read' : 'delivered';
      if (message.status !== nextStatus) {
        message.status = nextStatus;
        await this.deps.messageStore.putMessage(message);
        changed = true;
      }
    }
    if (changed) this.publish();
  }
}
