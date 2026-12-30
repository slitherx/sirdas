/**
 * Sirdas API sözleşmesi: sunucu, web ve mobil istemcinin paylaştığı tipler.
 * Şifreleme çıktıları burada yalnızca opak base64 metin olarak taşınır.
 */

export type Platform = 'web' | 'ios' | 'android';

export interface UserDto {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  emailVerified: boolean;
}

export interface PublicUserDto {
  id: string;
  displayName: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresInSec: number;
}

export interface AuthResponse {
  user: UserDto;
  tokens: AuthTokens;
}

/** Hesap verisi dışa aktarımı (KVKK/GDPR veri sahibi talebi). Düz metin mesaj içeriği içermez. */
export interface AccountExport {
  formatVersion: number;
  exportedAt: string;
  profile: {
    id: string;
    email: string;
    displayName: string;
    createdAt: string;
    emailVerified: boolean;
  };
  devices: Array<Record<string, unknown>>;
  envelopeMetadata: Array<Record<string, unknown>>;
  receiptEvents: Array<Record<string, unknown>>;
  attachments: Array<Record<string, unknown>>;
  attachmentGrants: Array<Record<string, unknown>>;
  sessions: Array<Record<string, unknown>>;
  notes: string[];
}

/**
 * Kayıt yanıtı. E-posta doğrulaması zorunluysa token verilmez; kullanıcı
 * önce e-postasındaki bağlantıyla adresini doğrulamalıdır.
 */
export type RegisterResponse =
  | { user: UserDto; tokens: AuthTokens; verificationRequired?: false }
  | { user: UserDto; tokens: null; verificationRequired: true };

export interface DeviceRegistrationRequest {
  name: string;
  platform: Platform;
}

export interface DeviceDto {
  userId: string;
  deviceId: number;
  name: string;
  platform: Platform;
  registrationId: number | null;
  identity: unknown | null;
  createdAt: string;
}

export interface EcSignedPreKeyPublic {
  keyId: number;
  publicKey: string;
  signature: string;
}

export interface EcOneTimePreKeyPublic {
  keyId: number;
  publicKey: string;
}

export interface KemOneTimePreKeyPublic {
  keyId: number;
  publicKey: string;
  signature: string;
}

/** İstemcinin sunucuya yüklediği açık prekey paketi. Özel anahtarlar asla yüklenmez. */
export interface KeyUploadPayload {
  registrationId: number;
  identity: unknown;
  ecSignedPreKey: EcSignedPreKeyPublic;
  ecOneTimePreKeys: EcOneTimePreKeyPublic[];
  kemOneTimePreKeys: KemOneTimePreKeyPublic[];
  kemLastResortPreKey: EcSignedPreKeyPublic | null;
}

/**
 * SDK'nın `PreKeyBundle` tipiyle yapısal olarak uyumlu tel formatı.
 * Sunucu bunu üretir; istemci `establishSession` çağrısına doğrudan verir.
 */
export interface PreKeyBundleDto {
  registrationId: number;
  deviceId: number;
  identity: unknown;
  ecSignedPreKey: EcSignedPreKeyPublic;
  ecOneTimePreKey: EcOneTimePreKeyPublic | null;
  kemOneTimePreKey: KemOneTimePreKeyPublic | null;
  kemLastResortPreKey: EcSignedPreKeyPublic | null;
}

/** Cihazın prekey havuzu durumu; istemci yenileme kararı için kullanır. */
export interface PreKeyStatusDto {
  ecOneTimeCount: number;
  kemOneTimeCount: number;
  maxEcKeyId: number;
  maxKemKeyId: number;
}

/**
 * Yalnızca tek kullanımlık prekey eklemek için yük. İmzalı EC prekey ve son
 * çare KEM anahtarına dokunmaz; böylece uçuş halindeki paketler bozulmaz.
 */
export interface OneTimePreKeyUploadPayload {
  ecOneTimePreKeys: EcOneTimePreKeyPublic[];
  kemOneTimePreKeys: KemOneTimePreKeyPublic[];
}

export interface EnvelopeDto {
  id: string;
  clientMessageId: string;
  senderUserId: string;
  senderDeviceId: number;
  recipientUserId: string;
  recipientDeviceId: number;
  ciphertext: string;
  createdAt: string;
  deliveredAt: string | null;
  readAt: string | null;
}

export type ReceiptStatus = 'delivered' | 'read';

export interface ReceiptEventDto {
  seq: number;
  messageId: string;
  clientMessageId: string;
  status: ReceiptStatus;
  at: string;
}

export interface ApiErrorBody {
  error: string;
  message: string;
}

export interface WsReadyEvent {
  type: 'ready';
  userId: string;
  deviceId: number;
}

export interface WsMessageEvent {
  type: 'message';
  envelope: EnvelopeDto;
}

export interface WsReceiptEvent {
  type: 'receipt';
  event: ReceiptEventDto;
}

export interface WsDeviceReplacedEvent {
  type: 'device_replaced';
  message: string;
}

export interface WsAccountDeletedEvent {
  type: 'account_deleted';
  message: string;
}

/** Push sağlayıcı adları. İlk sürümde yalnızca Expo Push Service kullanılır. */
export type PushProviderName = 'expo';

export interface PushTokenRegistration {
  token: string;
  provider: PushProviderName;
}

/**
 * Push bildiriminin veri yükü. İçerik, gönderen adı veya mesaj önizlemesi
 * içermez; yalnızca cihazı senkronize etmeye yarayan opak zarf kimliğidir.
 */
export interface PushNewMessageData {
  type: 'new_message';
  envelopeId: string;
}

export type WsServerEvent =
  | WsReadyEvent
  | WsMessageEvent
  | WsReceiptEvent
  | WsDeviceReplacedEvent
  | WsAccountDeletedEvent;

/** İstemci tarafı yerel mesaj geçmişi (sunucuda düz metin olarak tutulmaz). */
export type LocalMessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

/** Yerel mesaja bağlı şifreli ek bilgisi (anahtar yalnızca cihazda tutulur). */
export interface LocalAttachment {
  /** Sunucudaki opak blob kimliği */
  id: string;
  name: string;
  mime: string;
  /** Düz metin boyutu (bayt) */
  size: number;
  /** AES-256-GCM anahtarı (base64url) — cihaz içinde saklanır */
  key: string;
  /** AES-GCM nonce (base64url, 12 bayt) */
  iv: string;
  /** Düz metnin SHA-256 özeti (hex) */
  sha256: string;
  state: 'remote' | 'ready' | 'failed';
}

export interface LocalMessage {
  /** Yerel anahtar: sohbet + yön + clientMessageId */
  key: string;
  conversationId: string;
  clientMessageId: string;
  direction: 'in' | 'out';
  body: string;
  createdAt: string;
  status: LocalMessageStatus;
  serverId: string | null;
  senderDeviceId: number | null;
  attachment?: LocalAttachment | null;
}

export const PROTOCOL_VERSION = 1;
export const MAX_TEXT_LENGTH = 4000;
export const MAX_ATTACHMENT_BYTES = 16 * 1024 * 1024;
