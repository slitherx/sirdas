import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AccountExport,
  DeviceDto,
  EnvelopeDto,
  KeyUploadPayload,
  Platform,
  PreKeyBundleDto,
  PublicUserDto,
  ReceiptEventDto,
  ReceiptStatus,
  UserDto,
} from '@sirdas/shared';

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  created_at: string;
  email_verified_at: string | null;
}

interface RefreshTokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: number;
  revoked_at: number | null;
  created_at: number;
  device_id: number | null;
}

interface AuthTokenRow {
  id: string;
  user_id: string;
  kind: string;
  token_hash: string;
  expires_at: number;
  used_at: number | null;
  created_at: number;
}

export interface DeviceLinkRequestRow {
  id: string;
  user_id: string;
  requester_device_id: number;
  requester_public_key: string;
  packet: string | null;
  created_at: number;
  expires_at: number;
  completed_at: number | null;
}

interface DeviceRow {
  id: string;
  user_id: string;
  device_id: number;
  name: string;
  platform: string;
  registration_id: number | null;
  identity_key: string | null;
  ec_signed_pre_key: string | null;
  kem_last_resort_pre_key: string | null;
  created_at: string;
}

interface PreKeyRow {
  id: number;
  device_row_id: string;
  key_id: number;
  public_key: string;
  signature?: string;
  consumed_at: number | null;
}

interface EnvelopeRow {
  id: string;
  sender_user_id: string;
  sender_device_id: number;
  recipient_user_id: string;
  recipient_device_id: number;
  client_message_id: string;
  ciphertext: string;
  created_at: string;
  delivered_at: string | null;
  read_at: string | null;
}

interface ReceiptRow {
  seq: number;
  sender_user_id: string;
  message_id: string;
  client_message_id: string;
  status: string;
  at: string;
}

interface PushTokenRow {
  device_row_id: string;
  token: string;
  provider: string;
  updated_at: string;
}

interface AttachmentRow {
  id: string;
  owner_user_id: string;
  ciphertext: Uint8Array;
  ciphertext_size: number;
  ciphertext_sha256: string;
  created_at: string;
}

export interface StoredAttachment {
  id: string;
  ownerUserId: string;
  ciphertext: Uint8Array;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
}

export interface StoredUser extends UserDto {
  passwordHash: string;
}

export interface NewEnvelope {
  senderUserId: string;
  senderDeviceId: number;
  recipientUserId: string;
  recipientDeviceId: number;
  clientMessageId: string;
  ciphertext: string;
}

export interface ReceiptResult {
  envelope: EnvelopeDto | null;
  events: ReceiptEventDto[];
  changed: boolean;
}

function envelopeToDto(row: EnvelopeRow): EnvelopeDto {
  return {
    id: row.id,
    clientMessageId: row.client_message_id,
    senderUserId: row.sender_user_id,
    senderDeviceId: row.sender_device_id,
    recipientUserId: row.recipient_user_id,
    recipientDeviceId: row.recipient_device_id,
    ciphertext: row.ciphertext,
    createdAt: row.created_at,
    deliveredAt: row.delivered_at,
    readAt: row.read_at,
  };
}

function receiptToDto(row: ReceiptRow): ReceiptEventDto {
  return {
    seq: row.seq,
    messageId: row.message_id,
    clientMessageId: row.client_message_id,
    status: row.status as ReceiptStatus,
    at: row.at,
  };
}

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export class Store {
  constructor(private readonly db: DatabaseSync) {}

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // yoksay
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------- users

  createUser(input: {
    id: string;
    email: string;
    displayName: string;
    passwordHash: string;
    emailVerified?: boolean;
  }): UserDto {
    const createdAt = new Date().toISOString();
    const emailVerified = input.emailVerified === true;
    this.db
      .prepare(
        'INSERT INTO users (id, email, display_name, password_hash, created_at, email_verified_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        input.id,
        input.email,
        input.displayName,
        input.passwordHash,
        createdAt,
        emailVerified ? createdAt : null,
      );
    return {
      id: input.id,
      email: input.email,
      displayName: input.displayName,
      createdAt,
      emailVerified,
    };
  }

  findUserByEmail(email: string): StoredUser | null {
    const row = this.db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
    return row ? this.toStoredUser(row) : null;
  }

  findUserById(id: string): StoredUser | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
    return row ? this.toStoredUser(row) : null;
  }

  listOtherUsers(userId: string): PublicUserDto[] {
    const rows = this.db
      .prepare('SELECT id, display_name FROM users WHERE id != ? ORDER BY display_name COLLATE NOCASE LIMIT 500')
      .all(userId) as unknown as { id: string; display_name: string }[];
    return rows.map((row) => ({ id: row.id, displayName: row.display_name }));
  }

  private toStoredUser(row: UserRow): StoredUser {
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      createdAt: row.created_at,
      emailVerified: row.email_verified_at !== null,
      passwordHash: row.password_hash,
    };
  }

  // --------------------------------------------------------------- tokens

  createRefreshToken(input: {
    id: string;
    userId: string;
    tokenHash: string;
    expiresAt: number;
    deviceId?: number | null;
  }): void {
    this.db
      .prepare(
        'INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, created_at, device_id) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(input.id, input.userId, input.tokenHash, input.expiresAt, Date.now(), input.deviceId ?? null);
  }

  findRefreshToken(tokenHash: string): RefreshTokenRow | null {
    const row = this.db
      .prepare('SELECT * FROM refresh_tokens WHERE token_hash = ?')
      .get(tokenHash) as RefreshTokenRow | undefined;
    return row ?? null;
  }

  revokeRefreshToken(id: string): void {
    this.db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(Date.now(), id);
  }

  /** Bir cihaza bağlı tüm refresh token'larını iptal eder. */
  revokeRefreshTokensForDevice(userId: string, deviceId: number): number {
    const result = this.db
      .prepare(
        'UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND device_id = ? AND revoked_at IS NULL',
      )
      .run(Date.now(), userId, deviceId);
    return Number(result.changes);
  }

  /** Yeni tek kullanımlık auth token'ı (şifre sıfırlama vb.) oluşturur; aynı türden eski kullanılmamış token'ları iptal eder. */
  createAuthToken(input: { id: string; userId: string; kind: string; tokenHash: string; expiresAt: number }): void {
    this.transaction(() => {
      const now = Date.now();
      this.db
        .prepare('UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND kind = ? AND used_at IS NULL')
        .run(now, input.userId, input.kind);
      this.db
        .prepare(
          'INSERT INTO auth_tokens (id, user_id, kind, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(input.id, input.userId, input.kind, input.tokenHash, input.expiresAt, now);
    });
  }

  findAuthToken(kind: string, tokenHash: string): AuthTokenRow | null {
    const row = this.db
      .prepare('SELECT * FROM auth_tokens WHERE kind = ? AND token_hash = ?')
      .get(kind, tokenHash) as AuthTokenRow | undefined;
    return row ?? null;
  }

  /**
   * E-posta doğrulama token'ını tüketir ve kullanıcıyı doğrulanmış işaretler.
   * Token başka bir istekte tüketilmişse false döner. Tek transaction.
   */
  verifyEmailWithToken(input: { tokenId: string; userId: string }): boolean {
    return this.transaction(() => {
      const now = Date.now();
      const consumed = this.db
        .prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL')
        .run(now, input.tokenId);
      if (Number(consumed.changes) !== 1) return false;
      this.db
        .prepare('UPDATE users SET email_verified_at = ? WHERE id = ? AND email_verified_at IS NULL')
        .run(new Date(now).toISOString(), input.userId);
      return true;
    });
  }

  /**
   * Şifre sıfırlama token'ını tüketir, parolayı günceller, tüm refresh
   * oturumlarını ve kalan auth token'larını iptal eder. Tek transaction.
   */
  resetPasswordWithToken(input: { tokenId: string; userId: string; passwordHash: string }): boolean {
    return this.transaction(() => {
      const now = Date.now();
      const consumed = this.db
        .prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL')
        .run(now, input.tokenId);
      if (Number(consumed.changes) !== 1) return false;
      this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(input.passwordHash, input.userId);
      this.db
        .prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
        .run(now, input.userId);
      this.db
        .prepare('UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL')
        .run(now, input.userId);
      return true;
    });
  }

  /**
   * Hesabı ve sunucudaki tüm ilişkili verileri kalıcı olarak siler.
   *
   * - Kullanıcının gönderdiği/alınan zarflar ve bunlara ait makbuz olayları,
   * - cihazlar (prekey'ler ve push token'ları cascade ile),
   * - refresh token'lar ve kullanıcı satırı.
   *
   * Alıcıların cihazlarındaki yerel geçmiş silinemez (E2EE); bu, aydınlatma
   * metninde açıkça belirtilmelidir.
   */
  deleteAccount(userId: string): { deleted: boolean; envelopesDeleted: number; devicesDeleted: number } {
    return this.transaction(() => {
      const user = this.findUserById(userId);
      if (!user) return { deleted: false, envelopesDeleted: 0, devicesDeleted: 0 };
      this.db
        .prepare(
          `DELETE FROM receipt_events
            WHERE sender_user_id = ?
               OR message_id IN (SELECT id FROM envelopes WHERE sender_user_id = ? OR recipient_user_id = ?)`,
        )
        .run(userId, userId, userId);
      const envelopeResult = this.db
        .prepare('DELETE FROM envelopes WHERE sender_user_id = ? OR recipient_user_id = ?')
        .run(userId, userId);
      const deviceResult = this.db.prepare('DELETE FROM devices WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      return {
        deleted: true,
        envelopesDeleted: Number(envelopeResult.changes),
        devicesDeleted: Number(deviceResult.changes),
      };
    });
  }

  // -------------------------------------------------------------- devices

  /**
   * Kullanıcıya yeni bir cihaz ekler (en fazla 5). Mevcut cihazlara ve onların
   * bekleyen zarflarına dokunulmaz; yeni cihaz en küçük kullanılmayan değil,
   * en büyük cihaz numarasının bir fazlasını alır (ID'ler yeniden kullanılmaz).
   */
  registerDevice(userId: string, input: { name: string; platform: Platform }): DeviceDto {
    return this.transaction(() => {
      // Bağlama yarıda kalmış, anahtarı hiç yüklenmemiş eski cihaz satırlarını temizle.
      this.db
        .prepare(
          'DELETE FROM devices WHERE user_id = ? AND registration_id IS NULL AND created_at < ?',
        )
        .run(userId, new Date(Date.now() - 15 * 60 * 1000).toISOString());
      const countRow = this.db
        .prepare('SELECT COUNT(*) AS c, COALESCE(MAX(device_id), 0) AS maxId FROM devices WHERE user_id = ?')
        .get(userId) as { c: number; maxId: number };
      if (Number(countRow.c) >= 5) throw new Error('DEVICE_LIMIT');
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      const deviceId = Number(countRow.maxId) + 1;
      this.db
        .prepare(
          `INSERT INTO devices (id, user_id, device_id, name, platform, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(id, userId, deviceId, input.name, input.platform, createdAt);
      return {
        userId,
        deviceId,
        name: input.name,
        platform: input.platform,
        registrationId: null,
        identity: null,
        createdAt,
      };
    });
  }

  /**
   * Bir cihazı ve cihaza bağlı verileri (prekey'ler, push token'ı, refresh
   * token'ları) kaldırır. Kullanıcının diğer cihazları etkilenmez.
   */
  removeDevice(userId: string, deviceId: number): boolean {
    return this.transaction(() => {
      const device = this.getDeviceRow(userId, deviceId);
      if (!device) return false;
      this.revokeRefreshTokensForDevice(userId, deviceId);
      // Bu cihaza teslim edilmemiş/teslim edilmiş zarflar artık okunamaz.
      this.db
        .prepare('DELETE FROM envelopes WHERE recipient_user_id = ? AND recipient_device_id = ?')
        .run(userId, deviceId);
      const result = this.db.prepare('DELETE FROM devices WHERE id = ?').run(device.id);
      return Number(result.changes) > 0;
    });
  }

  // ------------------------------------------------------- device linking

  /** Yeni cihazın bağlama isteğini kaydeder; aynı cihazın eski isteklerini siler. */
  createLinkRequest(input: {
    id: string;
    userId: string;
    requesterDeviceId: number;
    publicKey: string;
    ttlMs: number;
  }): DeviceLinkRequestRow {
    return this.transaction(() => {
      const now = Date.now();
      this.db.prepare('DELETE FROM device_link_requests WHERE expires_at < ?').run(now);
      this.db
        .prepare('DELETE FROM device_link_requests WHERE user_id = ? AND requester_device_id = ?')
        .run(input.userId, input.requesterDeviceId);
      const expiresAt = now + input.ttlMs;
      this.db
        .prepare(
          `INSERT INTO device_link_requests
             (id, user_id, requester_device_id, requester_public_key, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(input.id, input.userId, input.requesterDeviceId, input.publicKey, now, expiresAt);
      return this.getLinkRequest(input.userId, input.id)!;
    });
  }

  getLinkRequest(userId: string, id: string): DeviceLinkRequestRow | null {
    const row = this.db
      .prepare('SELECT * FROM device_link_requests WHERE user_id = ? AND id = ?')
      .get(userId, id) as DeviceLinkRequestRow | undefined;
    return row ?? null;
  }

  /** Şifreli cihaz aktarım paketini isteğe bağlar (tek sefer). */
  storeLinkPacket(userId: string, id: string, packet: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE device_link_requests
            SET packet = ?, completed_at = ?
          WHERE user_id = ? AND id = ? AND packet IS NULL AND expires_at > ?`,
      )
      .run(packet, Date.now(), userId, id, Date.now());
    return Number(result.changes) === 1;
  }

  deleteLinkRequest(userId: string, id: string): boolean {
    const result = this.db
      .prepare('DELETE FROM device_link_requests WHERE user_id = ? AND id = ?')
      .run(userId, id);
    return Number(result.changes) > 0;
  }

  getDeviceRow(userId: string, deviceId: number): DeviceRow | null {
    const row = this.db
      .prepare('SELECT * FROM devices WHERE user_id = ? AND device_id = ?')
      .get(userId, deviceId) as DeviceRow | undefined;
    return row ?? null;
  }

  listDeviceRows(userId: string): DeviceRow[] {
    return this.db
      .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY device_id')
      .all(userId) as unknown as DeviceRow[];
  }

  listDevices(userId: string): DeviceDto[] {
    return this.listDeviceRows(userId).map((row) => this.deviceToDto(row));
  }

  getDeviceDto(userId: string, deviceId: number): DeviceDto | null {
    const row = this.getDeviceRow(userId, deviceId);
    return row ? this.deviceToDto(row) : null;
  }

  private deviceToDto(row: DeviceRow): DeviceDto {
    return {
      userId: row.user_id,
      deviceId: row.device_id,
      name: row.name,
      platform: row.platform as Platform,
      registrationId: row.registration_id,
      identity: parseJson<unknown>(row.identity_key),
      createdAt: row.created_at,
    };
  }

  storeDeviceKeys(userId: string, deviceId: number, payload: KeyUploadPayload): { ecAdded: number; kemAdded: number } {
    return this.transaction(() => {
      const device = this.getDeviceRow(userId, deviceId);
      if (!device) throw new Error('DEVICE_NOT_FOUND');
      this.db
        .prepare(
          `UPDATE devices
             SET registration_id = ?, identity_key = ?, ec_signed_pre_key = ?, kem_last_resort_pre_key = ?
           WHERE id = ?`,
        )
        .run(
          payload.registrationId,
          JSON.stringify(payload.identity),
          JSON.stringify(payload.ecSignedPreKey),
          payload.kemLastResortPreKey ? JSON.stringify(payload.kemLastResortPreKey) : null,
          device.id,
        );

      // Bu uç nokta cihazın kimliğini ve prekey paketini bütünüyle yeniler; eski
      // tek kullanımlık anahtarlar yeni kimlikle karışmasın diye önce temizlenir.
      this.db.prepare('DELETE FROM ec_one_time_prekeys WHERE device_row_id = ?').run(device.id);
      this.db.prepare('DELETE FROM kem_one_time_prekeys WHERE device_row_id = ?').run(device.id);

      let ecAdded = 0;
      const insertEc = this.db.prepare(
        'INSERT OR IGNORE INTO ec_one_time_prekeys (device_row_id, key_id, public_key) VALUES (?, ?, ?)',
      );
      for (const key of payload.ecOneTimePreKeys) {
        const result = insertEc.run(device.id, key.keyId, key.publicKey);
        ecAdded += Number(result.changes);
      }

      let kemAdded = 0;
      const insertKem = this.db.prepare(
        'INSERT OR IGNORE INTO kem_one_time_prekeys (device_row_id, key_id, public_key, signature) VALUES (?, ?, ?, ?)',
      );
      for (const key of payload.kemOneTimePreKeys) {
        const result = insertKem.run(device.id, key.keyId, key.publicKey, key.signature);
        kemAdded += Number(result.changes);
      }
      return { ecAdded, kemAdded };
    });
  }

  /**
   * Bir seferlik prekey'leri ATOMİK olarak tüketip hedef cihazın açık paketini döndürür.
   * Aynı prekey iki eşzamanlı çağrıya asla verilmez. Havuz bittiyse null döner.
   */
  fetchBundle(userId: string, deviceId: number): PreKeyBundleDto | null {
    return this.transaction(() => {
      const device = this.getDeviceRow(userId, deviceId);
      if (!device || device.registration_id === null || !device.identity_key || !device.ec_signed_pre_key) {
        return null;
      }
      const now = Date.now();

      const ec = this.db
        .prepare(
          `SELECT * FROM ec_one_time_prekeys
            WHERE device_row_id = ? AND consumed_at IS NULL
            ORDER BY id LIMIT 1`,
        )
        .get(device.id) as PreKeyRow | undefined;
      if (ec) {
        const claimed = this.db
          .prepare('UPDATE ec_one_time_prekeys SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL')
          .run(now, ec.id);
        if (Number(claimed.changes) !== 1) throw new Error('PREKEY_CLAIM_FAILED');
      }

      const kem = this.db
        .prepare(
          `SELECT * FROM kem_one_time_prekeys
            WHERE device_row_id = ? AND consumed_at IS NULL
            ORDER BY id LIMIT 1`,
        )
        .get(device.id) as PreKeyRow | undefined;
      if (kem) {
        const claimed = this.db
          .prepare('UPDATE kem_one_time_prekeys SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL')
          .run(now, kem.id);
        if (Number(claimed.changes) !== 1) throw new Error('PREKEY_CLAIM_FAILED');
      }

      const identity = parseJson<unknown>(device.identity_key);
      const ecSigned = parseJson<PreKeyBundleDto['ecSignedPreKey']>(device.ec_signed_pre_key);
      if (!identity || !ecSigned) return null;

      const kemLastResort = kem ? null : parseJson<PreKeyBundleDto['kemLastResortPreKey']>(device.kem_last_resort_pre_key);

      return {
        registrationId: device.registration_id,
        deviceId: device.device_id,
        identity,
        ecSignedPreKey: ecSigned,
        ecOneTimePreKey: ec ? { keyId: ec.key_id, publicKey: ec.public_key } : null,
        kemOneTimePreKey: kem
          ? { keyId: kem.key_id, publicKey: kem.public_key, signature: kem.signature ?? '' }
          : null,
        kemLastResortPreKey: kemLastResort ?? null,
      };
    });
  }

  preKeyCounts(userId: string, deviceId: number): { ecUnused: number; kemUnused: number } {
    const device = this.getDeviceRow(userId, deviceId);
    if (!device) return { ecUnused: 0, kemUnused: 0 };
    const ec = this.db
      .prepare('SELECT COUNT(*) AS c FROM ec_one_time_prekeys WHERE device_row_id = ? AND consumed_at IS NULL')
      .get(device.id) as { c: number };
    const kem = this.db
      .prepare('SELECT COUNT(*) AS c FROM kem_one_time_prekeys WHERE device_row_id = ? AND consumed_at IS NULL')
      .get(device.id) as { c: number };
    return { ecUnused: Number(ec.c), kemUnused: Number(kem.c) };
  }

  /** İstemcinin prekey yenileme kararı için güncel havuz durumu. */
  preKeyStatus(userId: string, deviceId: number): {
    ecOneTimeCount: number;
    kemOneTimeCount: number;
    maxEcKeyId: number;
    maxKemKeyId: number;
  } {
    const device = this.getDeviceRow(userId, deviceId);
    if (!device) {
      return { ecOneTimeCount: 0, kemOneTimeCount: 0, maxEcKeyId: 0, maxKemKeyId: 0 };
    }
    const ec = this.db
      .prepare(
        `SELECT COUNT(CASE WHEN consumed_at IS NULL THEN 1 END) AS unusedCount,
                COALESCE(MAX(key_id), 0) AS maxId
           FROM ec_one_time_prekeys WHERE device_row_id = ?`,
      )
      .get(device.id) as { unusedCount: number; maxId: number };
    const kem = this.db
      .prepare(
        `SELECT COUNT(CASE WHEN consumed_at IS NULL THEN 1 END) AS unusedCount,
                COALESCE(MAX(key_id), 0) AS maxId
           FROM kem_one_time_prekeys WHERE device_row_id = ?`,
      )
      .get(device.id) as { unusedCount: number; maxId: number };
    return {
      ecOneTimeCount: Number(ec.unusedCount),
      kemOneTimeCount: Number(kem.unusedCount),
      maxEcKeyId: Number(ec.maxId),
      maxKemKeyId: Number(kem.maxId),
    };
  }

  /**
   * Var olan imzalı EC prekey / son çare KEM anahtarına dokunmadan yalnızca
   * tek kullanımlık prekey ekler. Tüketilmiş eski ID'lerle çakışma olursa
   * INSERT OR IGNORE ile atlanır; eklenen sayılar döner.
   */
  storeOneTimePreKeys(
    userId: string,
    deviceId: number,
    payload: { ecOneTimePreKeys: { keyId: number; publicKey: string }[]; kemOneTimePreKeys: { keyId: number; publicKey: string; signature: string }[] },
  ): { ecAdded: number; kemAdded: number } {
    return this.transaction(() => {
      const device = this.getDeviceRow(userId, deviceId);
      if (!device) throw new Error('DEVICE_NOT_FOUND');
      let ecAdded = 0;
      const insertEc = this.db.prepare(
        'INSERT OR IGNORE INTO ec_one_time_prekeys (device_row_id, key_id, public_key) VALUES (?, ?, ?)',
      );
      for (const key of payload.ecOneTimePreKeys) {
        const result = insertEc.run(device.id, key.keyId, key.publicKey);
        ecAdded += Number(result.changes);
      }
      let kemAdded = 0;
      const insertKem = this.db.prepare(
        'INSERT OR IGNORE INTO kem_one_time_prekeys (device_row_id, key_id, public_key, signature) VALUES (?, ?, ?, ?)',
      );
      for (const key of payload.kemOneTimePreKeys) {
        const result = insertKem.run(device.id, key.keyId, key.publicKey, key.signature);
        kemAdded += Number(result.changes);
      }
      return { ecAdded, kemAdded };
    });
  }

  // ----------------------------------------------------------- push tokens

  /**
   * Cihaz başına tek push token'ı kaydeder. Aynı token başka bir cihazda
   * kayıtlıysa (uygulama yeniden kurulumu / hesap değişimi) eski kayıttan
   * silinir; böylece eski hesaba bildirim gitmez.
   */
  registerPushToken(
    userId: string,
    deviceId: number,
    input: { token: string; provider: string },
  ): { updatedAt: string } {
    return this.transaction(() => {
      const device = this.getDeviceRow(userId, deviceId);
      if (!device) throw new Error('DEVICE_NOT_FOUND');
      this.db
        .prepare('DELETE FROM device_push_tokens WHERE token = ? AND device_row_id != ?')
        .run(input.token, device.id);
      const updatedAt = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO device_push_tokens (device_row_id, token, provider, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(device_row_id) DO UPDATE SET
             token = excluded.token,
             provider = excluded.provider,
             updated_at = excluded.updated_at`,
        )
        .run(device.id, input.token, input.provider, updatedAt);
      return { updatedAt };
    });
  }

  removePushToken(userId: string, deviceId: number): number {
    const device = this.getDeviceRow(userId, deviceId);
    if (!device) return 0;
    const result = this.db.prepare('DELETE FROM device_push_tokens WHERE device_row_id = ?').run(device.id);
    return Number(result.changes);
  }

  /** Çıkışta kullanıcının tüm cihaz push token'larını kaldırır (tek cihaz politikası). */
  removePushTokensForUser(userId: string): number {
    const result = this.db
      .prepare(
        `DELETE FROM device_push_tokens
          WHERE device_row_id IN (SELECT id FROM devices WHERE user_id = ?)`,
      )
      .run(userId);
    return Number(result.changes);
  }

  listPushTokens(userId: string, deviceId: number): { token: string; provider: string }[] {
    const device = this.getDeviceRow(userId, deviceId);
    if (!device) return [];
    const rows = this.db
      .prepare('SELECT * FROM device_push_tokens WHERE device_row_id = ?')
      .all(device.id) as unknown as PushTokenRow[];
    return rows.map((row) => ({ token: row.token, provider: row.provider }));
  }

  // ------------------------------------------------------------- messages

  // ---------------------------------------------------------- attachments

  /** Şifreli blob'u opak biçimde saklar; sunucu içeriği çözemez. */
  createAttachment(input: {
    id: string;
    ownerUserId: string;
    ciphertext: Uint8Array;
    sha256: string;
  }): StoredAttachment {
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO attachments
           (id, owner_user_id, ciphertext, ciphertext_size, ciphertext_sha256, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(input.id, input.ownerUserId, input.ciphertext, input.ciphertext.length, input.sha256, createdAt);
    return {
      id: input.id,
      ownerUserId: input.ownerUserId,
      ciphertext: input.ciphertext,
      sizeBytes: input.ciphertext.length,
      sha256: input.sha256,
      createdAt,
    };
  }

  getAttachmentOwner(id: string): string | null {
    const row = this.db.prepare('SELECT owner_user_id FROM attachments WHERE id = ?').get(id) as
      | { owner_user_id: string }
      | undefined;
    return row?.owner_user_id ?? null;
  }

  /** Sahibi veya mesaj gönderimiyle yetkilendirilmiş alıcı blob'u okuyabilir. */
  getAttachmentForUser(id: string, userId: string): StoredAttachment | null {
    const row = this.db
      .prepare(
        `SELECT a.* FROM attachments a
          WHERE a.id = ?
            AND (a.owner_user_id = ?
                 OR EXISTS (SELECT 1 FROM attachment_grants g
                             WHERE g.attachment_id = a.id AND g.recipient_user_id = ?))`,
      )
      .get(id, userId, userId) as AttachmentRow | undefined;
    if (!row) return null;
    return {
      id: row.id,
      ownerUserId: row.owner_user_id,
      ciphertext: new Uint8Array(row.ciphertext),
      sizeBytes: Number(row.ciphertext_size),
      sha256: row.ciphertext_sha256,
      createdAt: row.created_at,
    };
  }

  /** Bir kullanıcıya (tüm cihazlarına) ek indirme yetkisi verir. */
  grantAttachment(attachmentId: string, recipientUserId: string): void {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO attachment_grants (attachment_id, recipient_user_id, created_at) VALUES (?, ?, ?)',
      )
      .run(attachmentId, recipientUserId, new Date().toISOString());
  }

  getEnvelopeRow(envelopeId: string): EnvelopeRow | null {
    const row = this.db.prepare('SELECT * FROM envelopes WHERE id = ?').get(envelopeId) as EnvelopeRow | undefined;
    return row ?? null;
  }

  getEnvelopeDto(envelopeId: string): EnvelopeDto | null {
    const row = this.getEnvelopeRow(envelopeId);
    return row ? envelopeToDto(row) : null;
  }

  /**
   * İdempotent mesaj ekleme: aynı gönderen cihaz + clientMessageId + alıcı
   * cihazı tekrarını teke indirger. Çoklu cihazda aynı mesaj alıcının her
   * cihazına ayrı zarf olarak gider; bu yüzden alıcı cihazı da anahtardır.
   */
  createEnvelope(input: NewEnvelope): { envelope: EnvelopeDto; duplicate: boolean } {
    return this.transaction(() => {
      const existing = this.db
        .prepare(
          `SELECT * FROM envelopes
            WHERE sender_user_id = ? AND sender_device_id = ? AND client_message_id = ?
              AND recipient_user_id = ? AND recipient_device_id = ?`,
        )
        .get(
          input.senderUserId,
          input.senderDeviceId,
          input.clientMessageId,
          input.recipientUserId,
          input.recipientDeviceId,
        ) as EnvelopeRow | undefined;
      if (existing) {
        return { envelope: envelopeToDto(existing), duplicate: true };
      }
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO envelopes
             (id, sender_user_id, sender_device_id, recipient_user_id, recipient_device_id,
              client_message_id, ciphertext, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.senderUserId,
          input.senderDeviceId,
          input.recipientUserId,
          input.recipientDeviceId,
          input.clientMessageId,
          input.ciphertext,
          createdAt,
        );
      const row = this.getEnvelopeRow(id);
      if (!row) throw new Error('ENVELOPE_INSERT_FAILED');
      return { envelope: envelopeToDto(row), duplicate: false };
    });
  }

  listPending(userId: string, deviceId: number): EnvelopeDto[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM envelopes
          WHERE recipient_user_id = ? AND recipient_device_id = ? AND delivered_at IS NULL
          ORDER BY created_at ASC, rowid ASC`,
      )
      .all(userId, deviceId) as unknown as EnvelopeRow[];
    return rows.map(envelopeToDto);
  }

  markDelivered(envelopeId: string, recipientUserId: string): ReceiptResult {
    return this.transaction(() => {
      const envelope = this.getEnvelopeRow(envelopeId);
      if (!envelope || envelope.recipient_user_id !== recipientUserId) {
        return { envelope: null, events: [], changed: false };
      }
      const events: ReceiptEventDto[] = [];
      const now = new Date().toISOString();
      if (!envelope.delivered_at) {
        this.db
          .prepare("UPDATE envelopes SET delivered_at = ?, ciphertext = '' WHERE id = ? AND delivered_at IS NULL")
          .run(now, envelope.id);
        envelope.delivered_at = now;
        // Şifreli metin alıcıya ulaştıktan sonra sunucuda tutulmaz; yalnızca
        // makbuz/tekrar tespiti için metadata kalır.
        envelope.ciphertext = '';
        events.push(this.insertReceipt(envelope, 'delivered', now));
      }
      return { envelope: envelopeToDto(envelope), events, changed: events.length > 0 };
    });
  }

  markRead(envelopeId: string, recipientUserId: string): ReceiptResult {
    return this.transaction(() => {
      const envelope = this.getEnvelopeRow(envelopeId);
      if (!envelope || envelope.recipient_user_id !== recipientUserId) {
        return { envelope: null, events: [], changed: false };
      }
      const events: ReceiptEventDto[] = [];
      const now = new Date().toISOString();
      if (!envelope.delivered_at) {
        this.db
          .prepare("UPDATE envelopes SET delivered_at = ?, ciphertext = '' WHERE id = ? AND delivered_at IS NULL")
          .run(now, envelope.id);
        envelope.delivered_at = now;
        envelope.ciphertext = '';
        events.push(this.insertReceipt(envelope, 'delivered', now));
      }
      if (!envelope.read_at) {
        this.db.prepare('UPDATE envelopes SET read_at = ? WHERE id = ? AND read_at IS NULL').run(now, envelope.id);
        envelope.read_at = now;
        events.push(this.insertReceipt(envelope, 'read', now));
      }
      return { envelope: envelopeToDto(envelope), events, changed: events.length > 0 };
    });
  }

  private insertReceipt(envelope: EnvelopeRow, status: ReceiptStatus, at: string): ReceiptEventDto {
    const result = this.db
      .prepare(
        `INSERT INTO receipt_events (sender_user_id, message_id, client_message_id, status, at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(envelope.sender_user_id, envelope.id, envelope.client_message_id, status, at);
    return {
      seq: Number(result.lastInsertRowid),
      messageId: envelope.id,
      clientMessageId: envelope.client_message_id,
      status,
      at,
    };
  }

  listReceipts(senderUserId: string, sinceSeq: number, limit = 500): ReceiptEventDto[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM receipt_events
          WHERE sender_user_id = ? AND seq > ?
          ORDER BY seq ASC LIMIT ?`,
      )
      .all(senderUserId, sinceSeq, limit) as unknown as ReceiptRow[];
    return rows.map(receiptToDto);
  }

  // -------------------------------------------------------------- cleanup

  /**
   * KVKK/GDPR veri sahibi talebi: kullanıcının sunucuda tutulan verilerinin
   * makine-okunur bir kopyasını üretir. Parola karması, token karmaları, ham
   * yenileme anahtarları ve şifreli mesaj/metin içerikleri dahil edilmez.
   */
  exportAccountData(userId: string): AccountExport | null {
    const user = this.findUserById(userId);
    if (!user) return null;
    const exportedAt = new Date().toISOString();
    const devices = this.listDevices(userId).map((device) => ({
      deviceId: device.deviceId,
      name: device.name,
      platform: device.platform,
      registrationId: device.registrationId,
      identity: device.identity,
      createdAt: device.createdAt,
    }));
    const envelopes = this.db
      .prepare(
        `SELECT id, sender_user_id, sender_device_id, recipient_user_id, recipient_device_id,
                client_message_id, created_at, delivered_at, read_at
           FROM envelopes
          WHERE sender_user_id = ? OR recipient_user_id = ?
          ORDER BY created_at, rowid`,
      )
      .all(userId, userId) as unknown as {
      id: string;
      sender_user_id: string;
      sender_device_id: number;
      recipient_user_id: string;
      recipient_device_id: number;
      client_message_id: string;
      created_at: string;
      delivered_at: string | null;
      read_at: string | null;
    }[];
    const receipts = this.db
      .prepare(
        `SELECT seq, message_id, client_message_id, status, at
           FROM receipt_events WHERE sender_user_id = ? ORDER BY seq`,
      )
      .all(userId) as unknown as {
      seq: number;
      message_id: string;
      client_message_id: string;
      status: string;
      at: string;
    }[];
    const ownedAttachments = this.db
      .prepare(
        `SELECT id, ciphertext_size, ciphertext_sha256, created_at
           FROM attachments WHERE owner_user_id = ? ORDER BY created_at`,
      )
      .all(userId) as unknown as {
      id: string;
      ciphertext_size: number;
      ciphertext_sha256: string;
      created_at: string;
    }[];
    const grants = this.db
      .prepare(
        `SELECT g.attachment_id, g.recipient_user_id, g.created_at, a.owner_user_id
           FROM attachment_grants g
           JOIN attachments a ON a.id = g.attachment_id
          WHERE g.recipient_user_id = ? OR a.owner_user_id = ?
          ORDER BY g.created_at`,
      )
      .all(userId, userId) as unknown as {
      attachment_id: string;
      recipient_user_id: string;
      created_at: string;
      owner_user_id: string;
    }[];
    const sessions = this.db
      .prepare(
        `SELECT device_id, created_at, expires_at, revoked_at
           FROM refresh_tokens WHERE user_id = ? ORDER BY created_at`,
      )
      .all(userId) as unknown as {
      device_id: number | null;
      created_at: number;
      expires_at: number;
      revoked_at: number | null;
    }[];
    const toIso = (value: number | null | undefined): string | null =>
      typeof value === 'number' ? new Date(value).toISOString() : null;
    return {
      formatVersion: 1,
      exportedAt,
      profile: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        createdAt: user.createdAt,
        emailVerified: user.emailVerified,
      },
      devices,
      envelopeMetadata: envelopes.map((row) => ({
        id: row.id,
        direction: row.sender_user_id === userId ? 'out' : 'in',
        senderUserId: row.sender_user_id,
        senderDeviceId: row.sender_device_id,
        recipientUserId: row.recipient_user_id,
        recipientDeviceId: row.recipient_device_id,
        clientMessageId: row.client_message_id,
        createdAt: row.created_at,
        deliveredAt: row.delivered_at,
        readAt: row.read_at,
      })),
      receiptEvents: receipts.map((row) => ({
        seq: row.seq,
        messageId: row.message_id,
        clientMessageId: row.client_message_id,
        status: row.status,
        at: row.at,
      })),
      attachments: ownedAttachments.map((row) => ({
        id: row.id,
        sizeBytes: row.ciphertext_size,
        ciphertextSha256: row.ciphertext_sha256,
        createdAt: row.created_at,
        grants: grants
          .filter((grant) => grant.attachment_id === row.id)
          .map((grant) => ({
            recipientUserId: grant.recipient_user_id,
            createdAt: grant.created_at,
          })),
      })),
      attachmentGrants: grants.map((row) => ({
        attachmentId: row.attachment_id,
        ownerUserId: row.owner_user_id,
        recipientUserId: row.recipient_user_id,
        createdAt: row.created_at,
      })),
      sessions: sessions.map((row) => ({
        deviceId: row.device_id,
        createdAt: toIso(row.created_at),
        expiresAt: toIso(row.expires_at),
        revokedAt: toIso(row.revoked_at),
      })),
      notes: [
        'Bu dosya, Sırdaş sunucusunda tutulan hesap verilerinizin bir kopyasıdır. Düz metin mesaj içerikleri ve medya dosyaları uçtan uca şifreli olduğu ve sunucuda tutulmadığı için bu dışa aktarımda yer almaz; mesaj geçmişiniz ve medyanız yalnızca cihazınızdadır.',
        'Zarf/makbuz kayıtları yalnızca teslim ve okundu üst verisini (kim, hangi cihaz, ne zaman) içerir; şifreli metin teslimden sonra sunucudan silinir.',
        'Şifre sıfırlama / e-posta doğrulama bağlantıları, token karmaları ve parola karması güvenlik gereği bu dosyaya dahil edilmez.',
        'Sahip olduğunuz şifreli ekler, sunucudaki saklama süresi (varsayılan 30 gün) içinde uygulamadan indirilebilir; burada yalnızca üst verileri listelenir.',
      ],
    };
  }

  cleanupExpired(
    retentionDays: number,
    attachmentRetentionDays = retentionDays,
  ): { envelopes: number; tokens: number; attachments: number } {
    const now = Date.now();
    const cutoff = new Date(now - Math.max(retentionDays, 1) * 24 * 60 * 60 * 1000).toISOString();
    const attachmentCutoff = new Date(
      now - Math.max(attachmentRetentionDays, 1) * 24 * 60 * 60 * 1000,
    ).toISOString();
    const envelopeResult = this.db.prepare('DELETE FROM envelopes WHERE created_at < ?').run(cutoff);
    const attachmentResult = this.db
      .prepare('DELETE FROM attachments WHERE created_at < ?')
      .run(attachmentCutoff);
    const tokenResult = this.db
      .prepare('DELETE FROM refresh_tokens WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)')
      .run(now, now - 24 * 60 * 60 * 1000);
    const authTokenResult = this.db
      .prepare('DELETE FROM auth_tokens WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?)')
      .run(now, now - 24 * 60 * 60 * 1000);
    return {
      envelopes: Number(envelopeResult.changes),
      tokens: Number(tokenResult.changes) + Number(authTokenResult.changes),
      attachments: Number(attachmentResult.changes),
    };
  }
}
