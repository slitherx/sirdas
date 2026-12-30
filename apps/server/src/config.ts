import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

export interface AppConfig {
  host: string;
  port: number;
  databasePath: string;
  jwtSecret: string;
  webOrigins: string[];
  envelopeRetentionDays: number;
  attachmentRetentionDays: number;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  isProduction: boolean;
  trustProxy: boolean;
  pushEnabled: boolean;
  expoAccessToken: string | null;
  appPublicUrl: string;
  emailFrom: string;
  smtpHost: string | null;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string | null;
  smtpPassword: string | null;
  emailDevOutbox: boolean;
  requireEmailVerification: boolean;
}

const DEV_JWT_SECRET = randomBytes(32).toString('hex');
let devSecretWarned = false;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const isProduction = env.NODE_ENV === 'production';
  const port = Number(env.PORT ?? 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT geçersiz.');
  }

  let jwtSecret = env.JWT_SECRET?.trim() ?? '';
  if (!jwtSecret) {
    if (isProduction) {
      throw new Error('Üretimde JWT_SECRET zorunludur (en az 32 rastgele bayt).');
    }
    if (!devSecretWarned) {
      devSecretWarned = true;
      console.warn('[uyarı] JWT_SECRET verilmedi; geliştirme için geçici bir anahtar üretildi.');
    }
    jwtSecret = DEV_JWT_SECRET;
  }
  if (isProduction && jwtSecret.length < 32) {
    throw new Error('JWT_SECRET en az 32 karakter olmalıdır.');
  }

  if (isProduction && !env.WEB_ORIGIN?.trim()) {
    throw new Error('Üretimde WEB_ORIGIN zorunludur (izin verilen web kaynakları, virgülle ayrılmış).');
  }

  const smtpHost = env.SMTP_HOST?.trim() || null;
  if (isProduction && !smtpHost) {
    throw new Error('Üretimde SMTP_HOST zorunludur (şifre sıfırlama e-postaları için).');
  }

  const webOrigins = (
    env.WEB_ORIGIN ??
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173,http://localhost:4180,http://127.0.0.1:4180'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return {
    host: env.HOST ?? '127.0.0.1',
    port,
    databasePath: env.SIRDAS_DB ? resolve(env.SIRDAS_DB) : resolve(process.cwd(), 'data', 'sirdas.db'),
    jwtSecret,
    webOrigins,
    envelopeRetentionDays: Number(env.ENVELOPE_RETENTION_DAYS ?? 30),
    attachmentRetentionDays: Number(env.ATTACHMENT_RETENTION_DAYS ?? 30),
    accessTokenTtlSeconds: 15 * 60,
    refreshTokenTtlSeconds: 30 * 24 * 60 * 60,
    isProduction,
    // Ters vekil (Nginx/Cloudflare) arkasında gerçek istemci IP'si için açın.
    trustProxy: env.TRUST_PROXY === 'true',
    pushEnabled: env.PUSH_ENABLED !== 'false',
    expoAccessToken: env.EXPO_ACCESS_TOKEN?.trim() || null,
    appPublicUrl: (env.APP_PUBLIC_URL?.trim() || webOrigins[0] || 'http://127.0.0.1:4173').replace(
      /\/+$/,
      '',
    ),
    emailFrom: env.EMAIL_FROM?.trim() || 'Sırdaş <no-reply@sirdas.local>',
    smtpHost,
    smtpPort: Number(env.SMTP_PORT ?? 587),
    smtpSecure: env.SMTP_SECURE === 'true',
    smtpUser: env.SMTP_USER?.trim() || null,
    smtpPassword: env.SMTP_PASSWORD || null,
    emailDevOutbox: !isProduction && env.EMAIL_DEV_OUTBOX === 'true',
    requireEmailVerification: isProduction
      ? env.REQUIRE_EMAIL_VERIFICATION !== 'false'
      : env.REQUIRE_EMAIL_VERIFICATION === 'true',
  };
}
