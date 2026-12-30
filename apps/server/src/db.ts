import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(file: string): DatabaseSync {
  if (file !== ':memory:') {
    mkdirSync(dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (file !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }
  migrate(db);
  return db;
}

function migrate(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      email_verified_at TEXT
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER,
      created_at INTEGER NOT NULL,
      device_id INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(user_id);

    CREATE TABLE IF NOT EXISTS auth_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_kind ON auth_tokens(user_id, kind, used_at);

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      registration_id INTEGER,
      identity_key TEXT,
      ec_signed_pre_key TEXT,
      kem_last_resort_pre_key TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, device_id)
    );

    CREATE TABLE IF NOT EXISTS ec_one_time_prekeys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_row_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      key_id INTEGER NOT NULL,
      public_key TEXT NOT NULL,
      consumed_at INTEGER,
      UNIQUE(device_row_id, key_id)
    );
    CREATE INDEX IF NOT EXISTS idx_ec_unused ON ec_one_time_prekeys(device_row_id, consumed_at, id);

    CREATE TABLE IF NOT EXISTS kem_one_time_prekeys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_row_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      key_id INTEGER NOT NULL,
      public_key TEXT NOT NULL,
      signature TEXT NOT NULL,
      consumed_at INTEGER,
      UNIQUE(device_row_id, key_id)
    );
    CREATE INDEX IF NOT EXISTS idx_kem_unused ON kem_one_time_prekeys(device_row_id, consumed_at, id);

    CREATE TABLE IF NOT EXISTS envelopes (
      id TEXT PRIMARY KEY,
      sender_user_id TEXT NOT NULL,
      sender_device_id INTEGER NOT NULL,
      recipient_user_id TEXT NOT NULL,
      recipient_device_id INTEGER NOT NULL,
      client_message_id TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      created_at TEXT NOT NULL,
      delivered_at TEXT,
      read_at TEXT,
      UNIQUE(sender_user_id, sender_device_id, client_message_id, recipient_user_id, recipient_device_id)
    );
    CREATE INDEX IF NOT EXISTS idx_envelopes_pending
      ON envelopes(recipient_user_id, recipient_device_id, delivered_at, created_at);
    CREATE INDEX IF NOT EXISTS idx_envelopes_recipient
      ON envelopes(recipient_user_id, recipient_device_id, created_at);

    CREATE TABLE IF NOT EXISTS receipt_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_user_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      client_message_id TEXT NOT NULL,
      status TEXT NOT NULL,
      at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_receipts_sender ON receipt_events(sender_user_id, seq);

    CREATE TABLE IF NOT EXISTS device_push_tokens (
      device_row_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
      token TEXT NOT NULL,
      provider TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_push_tokens_token ON device_push_tokens(token);

    CREATE TABLE IF NOT EXISTS device_link_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      requester_device_id INTEGER NOT NULL,
      requester_public_key TEXT NOT NULL,
      packet TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      completed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_link_requests_user ON device_link_requests(user_id, expires_at);

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ciphertext BLOB NOT NULL,
      ciphertext_size INTEGER NOT NULL,
      ciphertext_sha256 TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attachment_grants (
      attachment_id TEXT NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
      recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (attachment_id, recipient_user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_attachment_grants_recipient ON attachment_grants(recipient_user_id);
  `);

  // Eski veritabanları: e-posta doğrulama sütunu yoksa ekle ve mevcut
  // hesapları (doğrulama öncesi dönemden) doğrulanmış say.
  const userColumns = db.prepare('PRAGMA table_info(users)').all() as unknown as { name: string }[];
  if (!userColumns.some((column) => column.name === 'email_verified_at')) {
    db.exec('ALTER TABLE users ADD COLUMN email_verified_at TEXT;');
    db.exec('UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL;');
  }

  // Çoklu cihaz: refresh token'ı bir cihaza bağlayabilmek için sütun ekle.
  const refreshColumns = db.prepare('PRAGMA table_info(refresh_tokens)').all() as unknown as { name: string }[];
  if (!refreshColumns.some((column) => column.name === 'device_id')) {
    db.exec('ALTER TABLE refresh_tokens ADD COLUMN device_id INTEGER;');
  }

  // Eski zarf tekilliği yalnızca gönderen cihaz + clientMessageId'ye bakıyordu;
  // çoklu cihazda aynı mesaj her alıcı cihazına ayrı zarf olarak gider. Tekilliği
  // alıcı cihazı da içerecek biçimde genişletmek için tabloyu yeniden kur.
  const envelopeSql =
    (
      db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'envelopes'")
        .get() as { sql?: string } | undefined
    )?.sql ?? '';
  if (
    !envelopeSql.includes(
      'UNIQUE(sender_user_id, sender_device_id, client_message_id, recipient_user_id, recipient_device_id)',
    )
  ) {
    db.exec(`
      CREATE TABLE envelopes_migrated (
        id TEXT PRIMARY KEY,
        sender_user_id TEXT NOT NULL,
        sender_device_id INTEGER NOT NULL,
        recipient_user_id TEXT NOT NULL,
        recipient_device_id INTEGER NOT NULL,
        client_message_id TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        created_at TEXT NOT NULL,
        delivered_at TEXT,
        read_at TEXT,
        UNIQUE(sender_user_id, sender_device_id, client_message_id, recipient_user_id, recipient_device_id)
      );
      INSERT INTO envelopes_migrated
        (id, sender_user_id, sender_device_id, recipient_user_id, recipient_device_id,
         client_message_id, ciphertext, created_at, delivered_at, read_at)
        SELECT id, sender_user_id, sender_device_id, recipient_user_id, recipient_device_id,
               client_message_id, ciphertext, created_at, delivered_at, read_at
          FROM envelopes;
      DROP TABLE envelopes;
      ALTER TABLE envelopes_migrated RENAME TO envelopes;
      CREATE INDEX IF NOT EXISTS idx_envelopes_pending
        ON envelopes(recipient_user_id, recipient_device_id, delivered_at, created_at);
      CREATE INDEX IF NOT EXISTS idx_envelopes_recipient
        ON envelopes(recipient_user_id, recipient_device_id, created_at);
    `);
  }
}
