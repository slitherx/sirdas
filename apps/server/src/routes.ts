import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type {
  AuthTokens,
  DeviceDto,
  KeyUploadPayload,
  OneTimePreKeyUploadPayload,
  Platform,
  PushTokenRegistration,
  PublicUserDto,
  UserDto,
} from '@sirdas/shared';
import { MAX_ATTACHMENT_BYTES } from '@sirdas/shared';
import {
  generateRefreshToken,
  hashPassword,
  hashRefreshToken,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
} from './auth.js';
import type { AppConfig } from './config.js';
import { ConsoleEmailProvider, type EmailProvider } from './email.js';
import { sendNewMessagePush, type PushProvider } from './push.js';
import type { Store, StoredUser } from './store.js';
import type { RealtimeHub, WsTicketStore } from './ws.js';

export interface RouteDeps {
  config: AppConfig;
  store: Store;
  realtime: RealtimeHub;
  tickets: WsTicketStore;
  pushProvider: PushProvider;
  emailProvider: EmailProvider;
}

const uuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, 'geçersiz uuid');
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'geçersiz e-posta');
const passwordSchema = z.string().min(10, 'şifre en az 10 karakter olmalı').max(200);
const base64Schema = z.string().min(1).max(16_384);
const signedPreKeySchema = z.object({
  keyId: z.number().int().min(0).max(1_000_000),
  publicKey: base64Schema,
  signature: base64Schema,
});
const ecOneTimeSchema = z.object({
  keyId: z.number().int().min(0).max(1_000_000),
  publicKey: base64Schema,
});
const kemOneTimeSchema = z.object({
  keyId: z.number().int().min(0).max(1_000_000),
  publicKey: z.string().min(1).max(16_384),
  signature: base64Schema,
});

const registerBodySchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: z.string().trim().min(1).max(40),
});
const loginBodySchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});
const refreshBodySchema = z.object({ refreshToken: z.string().min(10).max(500) });
const deleteAccountBodySchema = z.object({ password: z.string().min(1).max(200) });
const exportAccountBodySchema = z.object({ password: z.string().min(1).max(200) });
const forgotPasswordBodySchema = z.object({ email: emailSchema });
const resetPasswordBodySchema = z.object({
  token: z.string().min(20).max(500),
  newPassword: passwordSchema,
});
const verifyEmailBodySchema = z.object({ token: z.string().min(20).max(500) });
const resendVerificationBodySchema = z.object({ email: emailSchema });
const linkRequestBodySchema = z.object({
  id: uuidSchema,
  publicKey: z.string().regex(/^[A-Za-z0-9+/]{43}=$/, 'geçersiz aktarım anahtarı'),
});
const linkPacketBodySchema = z.object({ packet: z.string().min(50).max(131_072) });
const deviceBodySchema = z.object({
  name: z.string().trim().min(1).max(60),
  platform: z.enum(['web', 'ios', 'android']),
});
const keyUploadSchema = z.object({
  registrationId: z.number().int().min(1).max(16_383),
  identity: z.unknown(),
  ecSignedPreKey: signedPreKeySchema,
  ecOneTimePreKeys: z.array(ecOneTimeSchema).max(200),
  kemOneTimePreKeys: z.array(kemOneTimeSchema).max(100),
  kemLastResortPreKey: signedPreKeySchema.nullable().optional(),
});
const messageBodySchema = z.object({
  recipientUserId: uuidSchema,
  recipientDeviceId: z.number().int().min(1).max(5),
  clientMessageId: uuidSchema,
  ciphertext: z.string().min(1).max(262_144),
  attachmentId: uuidSchema.optional(),
});
// Expo push token: ExponentPushToken[...] veya ExpoPushToken[...].
const pushTokenBodySchema = z.object({
  token: z
    .string()
    .min(10)
    .max(512)
    .regex(/^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/, 'geçersiz push token'),
  provider: z.enum(['expo']),
});
const oneTimePreKeyUploadSchema = z.object({
  ecOneTimePreKeys: z.array(ecOneTimeSchema).max(200),
  kemOneTimePreKeys: z.array(kemOneTimeSchema).max(100),
});

const authRateLimit = { rateLimit: { max: 20, timeWindow: '1 minute' } };
const messageRateLimit = { rateLimit: { max: 240, timeWindow: '1 minute' } };

function errorBody(error: string, message: string) {
  return { error, message };
}

function parseWith<T>(
  schema: z.ZodType<T>,
  input: unknown,
  reply: FastifyReply,
): T | null {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    void reply.code(400).send(errorBody('VALIDATION_ERROR', 'İstek alanları geçersiz.'));
    return null;
  }
  return parsed.data;
}

function toUserDto(user: StoredUser): UserDto {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt,
    emailVerified: user.emailVerified,
  };
}

export async function registerRoutes(app: FastifyInstance, deps: RouteDeps): Promise<void> {
  const { config, store, realtime, tickets, pushProvider, emailProvider } = deps;

  function escapeHtml(value: string): string {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  async function sendPasswordResetEmail(user: StoredUser, token: string): Promise<void> {
    const resetUrl = `${config.appPublicUrl}/?reset=${encodeURIComponent(token)}`;
    const name = escapeHtml(user.displayName);
    const text = [
      `Merhaba ${user.displayName},`,
      '',
      'Sırdaş hesabınız için şifre sıfırlama talebi aldık.',
      'Aşağıdaki bağlantıyı açıp yeni şifrenizi belirleyebilirsiniz:',
      '',
      resetUrl,
      '',
      'Bağlantı 30 dakika geçerlidir ve yalnızca bir kez kullanılabilir.',
      'Bu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz; şifreniz değişmez.',
      '',
      'Sırdaş',
    ].join('\n');
    const html = [
      `<p>Merhaba ${name},</p>`,
      '<p>Sırdaş hesabınız için şifre sıfırlama talebi aldık. Yeni şifrenizi belirlemek için aşağıdaki bağlantıyı kullanın:</p>',
      `<p><a href="${escapeHtml(resetUrl)}">Şifremi sıfırla</a></p>`,
      '<p>Bağlantı 30 dakika geçerlidir ve yalnızca bir kez kullanılabilir. Bu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz.</p>',
      '<p>Sırdaş</p>',
    ].join('');
    await emailProvider.send({
      to: user.email,
      subject: 'Sırdaş şifre sıfırlama',
      text,
      html,
    });
  }

  async function sendVerificationEmail(
    user: Pick<StoredUser, 'email' | 'displayName'>,
    token: string,
  ): Promise<void> {
    const verifyUrl = `${config.appPublicUrl}/?verify=${encodeURIComponent(token)}`;
    const name = escapeHtml(user.displayName);
    const text = [
      `Merhaba ${user.displayName},`,
      '',
      'Sırdaş hesabınızı oluşturduğunuz için teşekkürler. E-posta adresinizi doğrulamak için aşağıdaki bağlantıyı açın:',
      '',
      verifyUrl,
      '',
      'Bağlantı 24 saat geçerlidir ve yalnızca bir kez kullanılabilir.',
      'Bu hesabı siz oluşturmadıysanız bu e-postayı yok sayabilirsiniz.',
      '',
      'Sırdaş',
    ].join('\n');
    const html = [
      `<p>Merhaba ${name},</p>`,
      '<p>Sırdaş hesabınızı oluşturduğunuz için teşekkürler. E-posta adresinizi doğrulamak için aşağıdaki bağlantıyı kullanın:</p>',
      `<p><a href="${escapeHtml(verifyUrl)}">E-postamı doğrula</a></p>`,
      '<p>Bağlantı 24 saat geçerlidir ve yalnızca bir kez kullanılabilir. Bu hesabı siz oluşturmadıysanız bu e-postayı yok sayabilirsiniz.</p>',
      '<p>Sırdaş</p>',
    ].join('');
    await emailProvider.send({
      to: user.email,
      subject: 'Sırdaş e-posta doğrulama',
      text,
      html,
    });
  }

  /** E-posta doğrulama bağlantısı oluşturur ve gönderir. Hata kayda geçer, kayıt akışını bozmaz. */
  async function issueVerificationEmail(
    user: Pick<StoredUser, 'id' | 'email' | 'displayName'>,
    log: FastifyRequest['log'],
  ): Promise<void> {
    const token = randomBytes(32).toString('base64url');
    store.createAuthToken({
      id: randomUUID(),
      userId: user.id,
      kind: 'email_verify',
      tokenHash: hashRefreshToken(token),
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    });
    try {
      await sendVerificationEmail(user, token);
    } catch (error) {
      log.warn({ err: error }, 'E-posta doğrulama e-postası gönderilemedi');
    }
  }

  async function issueTokens(userId: string, deviceId: number | null = null): Promise<AuthTokens> {
    const accessToken = await signAccessToken(
      userId,
      config.jwtSecret,
      config.accessTokenTtlSeconds,
      deviceId,
    );
    const refreshToken = generateRefreshToken();
    store.createRefreshToken({
      id: randomUUID(),
      userId,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: Date.now() + config.refreshTokenTtlSeconds * 1000,
      deviceId,
    });
    return { accessToken, refreshToken, expiresInSec: config.accessTokenTtlSeconds };
  }

  interface RequestSession {
    userId: string;
    /** Erişim token'ı bir cihaza bağlıysa o cihazın numarası; değilse null. */
    deviceId: number | null;
  }

  async function requireSession(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<RequestSession | null> {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      void reply.code(401).send(errorBody('UNAUTHORIZED', 'Oturum gerekli.'));
      return null;
    }
    const claims = await verifyAccessToken(header.slice('Bearer '.length), config.jwtSecret);
    const user = claims ? store.findUserById(claims.userId) : null;
    if (!claims || !user) {
      void reply.code(401).send(errorBody('UNAUTHORIZED', 'Oturum geçersiz veya süresi dolmuş.'));
      return null;
    }
    if (config.requireEmailVerification && !user.emailVerified) {
      void reply
        .code(403)
        .send(errorBody('EMAIL_NOT_VERIFIED', 'E-posta adresiniz doğrulanmamış. Gelen kutunuzdaki bağlantıyı kullanın.'));
      return null;
    }
    return { userId: claims.userId, deviceId: claims.deviceId };
  }

  async function requireUser(request: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    const session = await requireSession(request, reply);
    return session ? session.userId : null;
  }

  /** İstemcinin taşıdığı cihaz ipucu (X-Sirdas-Device); erişim token'ı cihaza bağlıysa yok sayılır. */
  function deviceHint(request: FastifyRequest): number | null {
    const raw = request.headers['x-sirdas-device'];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (!value || !/^[1-5]$/.test(value.trim())) return null;
    return Number(value.trim());
  }

  /**
   * Cihaza bağlı uç noktalar için oturum: cihaz numarası önce erişim token'ındaki
   * `did` talebinden, yoksa X-Sirdas-Device başlığından, o da yoksa eski
   * istemcilerle uyum için 1'den gelir. Kayıtlı olmayan cihaz reddedilir.
   */
  async function requireDevice(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<{ userId: string; deviceId: number } | null> {
    const session = await requireSession(request, reply);
    if (!session) return null;
    const deviceId = session.deviceId ?? deviceHint(request) ?? 1;
    if (!store.getDeviceRow(session.userId, deviceId)) {
      void reply.code(409).send(errorBody('DEVICE_REPLACED', 'Bu cihaz artık etkin değil; yeniden giriş yapın.'));
      return null;
    }
    return { userId: session.userId, deviceId };
  }

  // ---------------------------------------------------------------- health

  app.get('/api/health', async () => ({ ok: true, service: 'sirdas', time: new Date().toISOString() }));

  // Yalnızca geliştirme/test: son geliştirme e-postalarını (token dahil) okumak için.
  if (config.emailDevOutbox && emailProvider instanceof ConsoleEmailProvider) {
    app.get('/api/dev/emails', async () => ({ messages: emailProvider.outbox }));
  }

  // ------------------------------------------------------------------ auth

  app.post('/api/auth/register', { config: authRateLimit }, async (request, reply) => {
    // Kayıt yeni bir kullanıcı içindir; ancak istemci silinmiş bir cihazın
    // token'ıyla buraya gelirse yeni cihaz ekleyemez (kaldırılan cihaz geri dönemez).
    const existingAuth = request.headers.authorization;
    if (existingAuth?.startsWith('Bearer ')) {
      const claims = await verifyAccessToken(existingAuth.slice('Bearer '.length), config.jwtSecret);
      if (claims?.deviceId && !store.getDeviceRow(claims.userId, claims.deviceId)) {
        return reply
          .code(409)
          .send(errorBody('DEVICE_REPLACED', 'Bu cihaz hesabınızdan kaldırıldı; yeniden giriş yapın.'));
      }
    }
    const body = parseWith(registerBodySchema, request.body, reply);
    if (!body) return;
    if (store.findUserByEmail(body.email)) {
      return reply.code(409).send(errorBody('EMAIL_TAKEN', 'Bu e-posta zaten kayıtlı.'));
    }
    const passwordHash = await hashPassword(body.password);
    const user = store.createUser({
      id: randomUUID(),
      email: body.email,
      displayName: body.displayName,
      passwordHash,
      emailVerified: !config.requireEmailVerification,
    });
    if (config.requireEmailVerification) {
      await issueVerificationEmail(user, request.log);
      return reply.code(201).send({ user, tokens: null, verificationRequired: true });
    }
    const tokens = await issueTokens(user.id);
    return reply.code(201).send({ user, tokens });
  });

  app.post('/api/auth/login', { config: authRateLimit }, async (request, reply) => {
    const body = parseWith(loginBodySchema, request.body, reply);
    if (!body) return;
    const user = store.findUserByEmail(body.email);
    const valid = user ? await verifyPassword(body.password, user.passwordHash) : false;
    if (!user || !valid) {
      return reply.code(401).send(errorBody('INVALID_CREDENTIALS', 'E-posta veya şifre hatalı.'));
    }
    if (config.requireEmailVerification && !user.emailVerified) {
      return reply
        .code(403)
        .send(
          errorBody(
            'EMAIL_NOT_VERIFIED',
            'E-posta adresiniz doğrulanmamış. Gelen kutunuzdaki doğrulama bağlantısını kullanın veya yeni bir bağlantı isteyin.',
          ),
        );
    }
    const hint = deviceHint(request);
    const boundDevice = hint && store.getDeviceRow(user.id, hint) ? hint : null;
    const tokens = await issueTokens(user.id, boundDevice);
    return { user: toUserDto(user), tokens };
  });

  app.post('/api/auth/refresh', { config: authRateLimit }, async (request, reply) => {
    const body = parseWith(refreshBodySchema, request.body, reply);
    if (!body) return;
    const row = store.findRefreshToken(hashRefreshToken(body.refreshToken));
    const now = Date.now();
    if (!row || row.revoked_at !== null || row.expires_at < now) {
      return reply.code(401).send(errorBody('INVALID_REFRESH_TOKEN', 'Yenileme anahtarı geçersiz.'));
    }
    const refreshUser = store.findUserById(row.user_id);
    if (!refreshUser || (config.requireEmailVerification && !refreshUser.emailVerified)) {
      return reply.code(401).send(errorBody('INVALID_REFRESH_TOKEN', 'Yenileme anahtarı geçersiz.'));
    }
    const hint = deviceHint(request);
    let boundDeviceId = row.device_id;
    if (boundDeviceId !== null) {
      // Cihaza bağlı token yalnızca o cihazdan (ve cihaz hâlâ etkinse) yenilenir.
      if (hint !== boundDeviceId || !store.getDeviceRow(row.user_id, boundDeviceId)) {
        return reply.code(401).send(errorBody('INVALID_REFRESH_TOKEN', 'Yenileme anahtarı geçersiz.'));
      }
    } else if (hint && store.getDeviceRow(row.user_id, hint)) {
      // İlk kayıt/giriş sonrası cihaz kaydı tamamlanınca token cihaza bağlanır.
      boundDeviceId = hint;
    }
    store.revokeRefreshToken(row.id);
    return { tokens: await issueTokens(row.user_id, boundDeviceId) };
  });

  app.post('/api/auth/password/forgot', { config: authRateLimit }, async (request, reply) => {
    const body = parseWith(forgotPasswordBodySchema, request.body, reply);
    if (!body) return;
    const user = store.findUserByEmail(body.email);
    if (user) {
      const token = randomBytes(32).toString('base64url');
      store.createAuthToken({
        id: randomUUID(),
        userId: user.id,
        kind: 'password_reset',
        tokenHash: hashRefreshToken(token),
        expiresAt: Date.now() + 30 * 60 * 1000,
      });
      try {
        await sendPasswordResetEmail(user, token);
      } catch (error) {
        request.log.warn({ err: error }, 'Şifre sıfırlama e-postası gönderilemedi');
      }
    }
    // E-posta kayıtlı olsun olmasın aynı yanıt: hesap varlığı sızdırılmaz.
    return { ok: true };
  });

  app.post('/api/auth/verify-email', { config: authRateLimit }, async (request, reply) => {
    const body = parseWith(verifyEmailBodySchema, request.body, reply);
    if (!body) return;
    const invalid = () =>
      reply
        .code(400)
        .send(errorBody('INVALID_VERIFICATION_TOKEN', 'Bağlantı geçersiz veya süresinin dolmuş olabilir.'));
    const row = store.findAuthToken('email_verify', hashRefreshToken(body.token));
    const now = Date.now();
    if (!row || row.used_at !== null || row.expires_at < now) return invalid();
    const user = store.findUserById(row.user_id);
    if (!user) return invalid();
    const verified = store.verifyEmailWithToken({ tokenId: row.id, userId: row.user_id });
    if (!verified) return invalid();
    const updated = store.findUserById(row.user_id) ?? user;
    const tokens = await issueTokens(user.id);
    return { user: toUserDto(updated), tokens };
  });

  app.post('/api/auth/verify-email/resend', { config: authRateLimit }, async (request, reply) => {
    const body = parseWith(resendVerificationBodySchema, request.body, reply);
    if (!body) return;
    const user = store.findUserByEmail(body.email);
    if (user && !user.emailVerified) {
      await issueVerificationEmail(user, request.log);
    }
    // Hesap var/yok veya zaten doğrulanmış olsun aynı yanıt.
    return { ok: true };
  });

  app.post('/api/auth/password/reset', { config: authRateLimit }, async (request, reply) => {
    const body = parseWith(resetPasswordBodySchema, request.body, reply);
    if (!body) return;
    const row = store.findAuthToken('password_reset', hashRefreshToken(body.token));
    const now = Date.now();
    if (
      !row ||
      row.used_at !== null ||
      row.expires_at < now ||
      !store.findUserById(row.user_id)
    ) {
      return reply
        .code(400)
        .send(errorBody('INVALID_RESET_TOKEN', 'Bağlantı geçersiz veya süresinin dolmuş olabilir.'));
    }
    const passwordHash = await hashPassword(body.newPassword);
    const updated = store.resetPasswordWithToken({
      tokenId: row.id,
      userId: row.user_id,
      passwordHash,
    });
    if (!updated) {
      return reply
        .code(400)
        .send(errorBody('INVALID_RESET_TOKEN', 'Bağlantı geçersiz veya süresinin dolmuş olabilir.'));
    }
    return { ok: true };
  });

  app.post('/api/auth/logout', { config: authRateLimit }, async (request, reply) => {
    const parsed = refreshBodySchema.safeParse(request.body);
    if (parsed.success) {
      const row = store.findRefreshToken(hashRefreshToken(parsed.data.refreshToken));
      if (row) {
        store.revokeRefreshToken(row.id);
        // Cihaza bağlı oturum çıkışı o cihazı kaldırır (prekey/push/refresh
        // token'larıyla birlikte). Diğer cihazların oturumları korunur.
        // Henüz cihaza bağlanmamış (bağlama ekranındaki) oturumlarda cihaz
        // ipucu kullanılır; böylece yarıda kalan cihaz kaydı temizlenir.
        const deviceId = row.device_id ?? deviceHint(request);
        if (deviceId !== null && store.getDeviceRow(row.user_id, deviceId)) {
          store.removeDevice(row.user_id, deviceId);
          realtime.notifyDeviceRemoved(row.user_id, deviceId);
        }
      }
    }
    return reply.code(204).send();
  });

  app.get('/api/me', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    const user = store.findUserById(userId);
    if (!user) return reply.code(401).send(errorBody('UNAUTHORIZED', 'Oturum gerekli.'));
    return { user: toUserDto(user) };
  });

  app.post('/api/account/delete', { config: authRateLimit }, async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    const body = parseWith(deleteAccountBodySchema, request.body, reply);
    if (!body) return;
    const user = store.findUserById(userId);
    if (!user) return reply.code(401).send(errorBody('UNAUTHORIZED', 'Oturum gerekli.'));
    const valid = await verifyPassword(body.password, user.passwordHash);
    if (!valid) {
      return reply.code(401).send(errorBody('INVALID_PASSWORD', 'Şifre hatalı.'));
    }
    const result = store.deleteAccount(userId);
    realtime.notifyAccountDeleted(userId);
    return {
      ok: true,
      envelopesDeleted: result.envelopesDeleted,
      devicesDeleted: result.devicesDeleted,
    };
  });

  // KVKK/GDPR veri sahibi talebi: parola onayıyla sunucudaki verilerin kopyası.
  app.post('/api/account/export', { config: authRateLimit }, async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    const body = parseWith(exportAccountBodySchema, request.body, reply);
    if (!body) return;
    const user = store.findUserById(userId);
    if (!user) return reply.code(401).send(errorBody('UNAUTHORIZED', 'Oturum gerekli.'));
    const valid = await verifyPassword(body.password, user.passwordHash);
    if (!valid) {
      return reply.code(401).send(errorBody('INVALID_PASSWORD', 'Şifre hatalı.'));
    }
    const data = store.exportAccountData(userId);
    if (!data) return reply.code(401).send(errorBody('UNAUTHORIZED', 'Oturum gerekli.'));
    reply.header('Cache-Control', 'no-store');
    return { export: data };
  });

  // ----------------------------------------------------------------- users

  app.get('/api/users', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    const users: PublicUserDto[] = store.listOtherUsers(userId);
    return { users };
  });

  app.get('/api/users/:userId/devices', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    const params = request.params as { userId?: string };
    if (!params.userId || !store.findUserById(params.userId)) {
      return reply.code(404).send(errorBody('USER_NOT_FOUND', 'Kullanıcı bulunamadı.'));
    }
    const devices = store.listDevices(params.userId).filter((device) => device.registrationId !== null);
    return { devices };
  });

  app.get('/api/users/:userId/devices/:deviceId/bundle', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    const params = request.params as { userId?: string; deviceId?: string };
    const deviceId = Number(params.deviceId);
    if (!params.userId || !Number.isInteger(deviceId) || deviceId < 1 || deviceId > 5) {
      return reply.code(400).send(errorBody('VALIDATION_ERROR', 'Cihaz bilgisi geçersiz.'));
    }
    const bundle = store.fetchBundle(params.userId, deviceId);
    if (!bundle) {
      return reply.code(404).send(
        errorBody('RECIPIENT_KEYS_UNAVAILABLE', 'Alıcının bu cihazı için şifreleme anahtarı yok.'),
      );
    }
    return { bundle };
  });

  // --------------------------------------------------------------- devices

  app.post('/api/devices/register', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    // Token silinmiş bir cihaza bağlıysa o cihaz kendini yeniden kaydedemez.
    if (session.deviceId !== null && !store.getDeviceRow(session.userId, session.deviceId)) {
      return reply
        .code(409)
        .send(errorBody('DEVICE_REPLACED', 'Bu cihaz hesabınızdan kaldırıldı; yeniden giriş yapın.'));
    }
    const body = parseWith(deviceBodySchema, request.body, reply);
    if (!body) return;
    try {
      const device: DeviceDto = store.registerDevice(session.userId, {
        name: body.name,
        platform: body.platform as Platform,
      });
      return reply.code(201).send({ device });
    } catch (error) {
      if (error instanceof Error && error.message === 'DEVICE_LIMIT') {
        return reply
          .code(409)
          .send(errorBody('DEVICE_LIMIT', 'Bu hesapta en fazla 5 cihaz etkin olabilir.'));
      }
      throw error;
    }
  });

  app.get('/api/devices/me', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    if (session.deviceId !== null) {
      // Token bir cihaza bağlı: o cihaz kaldırılmışsa istemci bunu bilmeli.
      const device = store.getDeviceDto(session.userId, session.deviceId);
      if (!device) {
        return reply
          .code(409)
          .send(errorBody('DEVICE_REPLACED', 'Bu cihaz hesabınızdan kaldırıldı; yeniden giriş yapın.'));
      }
      return { device, boundDeviceId: session.deviceId };
    }
    // Yeni giriş/ilk kurulum: cihaz ipucu yoksa eski istemcilerle uyum için 1.
    const deviceId = deviceHint(request) ?? 1;
    return { device: store.getDeviceDto(session.userId, deviceId), boundDeviceId: session.deviceId };
  });

  /** Kullanıcının kendi cihazları (cihaz yönetimi ekranı için). */
  app.get('/api/devices', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const currentDeviceId =
      session.deviceId ?? (store.getDeviceRow(session.userId, deviceHint(request) ?? 1) ? (deviceHint(request) ?? 1) : null);
    return {
      devices: store.listDevices(session.userId),
      currentDeviceId,
    };
  });

  app.delete('/api/devices/:deviceId', async (request, reply) => {
    const session = await requireDevice(request, reply);
    if (!session) return;
    const params = request.params as { deviceId?: string };
    const target = Number(params.deviceId);
    if (!Number.isInteger(target) || target < 1 || target > 5) {
      return reply.code(400).send(errorBody('VALIDATION_ERROR', 'Cihaz bilgisi geçersiz.'));
    }
    if (target === session.deviceId) {
      return reply
        .code(400)
        .send(errorBody('CANNOT_REMOVE_CURRENT_DEVICE', 'Bu cihazdan çıkmak için çıkış yapın.'));
    }
    if (!store.getDeviceRow(session.userId, target)) {
      return reply.code(404).send(errorBody('DEVICE_NOT_FOUND', 'Cihaz bulunamadı.'));
    }
    store.removeDevice(session.userId, target);
    realtime.notifyDeviceRemoved(session.userId, target);
    return { ok: true };
  });

  // Cihaz bağlama (linked device): yeni cihaz kısa ömürlü bir aktarım isteği
  // oluşturur; mevcut bir cihaz, kullanıcı tarafından kopyalanan aktarım kodunu
  // doğrulayıp hesap kimliğini uçtan uca şifreli bir paketle bu isteğe bırakır.
  // Sunucu yalnızca açık anahtar ve şifreli paketi görür; gizli anahtarları göremez.
  app.post('/api/devices/link/requests', { config: authRateLimit }, async (request, reply) => {
    const session = await requireDevice(request, reply);
    if (!session) return;
    const body = parseWith(linkRequestBodySchema, request.body, reply);
    if (!body) return;
    const row = store.createLinkRequest({
      id: body.id,
      userId: session.userId,
      requesterDeviceId: session.deviceId,
      publicKey: body.publicKey,
      ttlMs: 5 * 60 * 1000,
    });
    return reply.code(201).send({
      request: {
        id: row.id,
        requesterDeviceId: row.requester_device_id,
        publicKey: row.requester_public_key,
        expiresAt: row.expires_at,
      },
    });
  });

  app.get('/api/devices/link/requests/:id', { config: authRateLimit }, async (request, reply) => {
    const session = await requireDevice(request, reply);
    if (!session) return;
    const params = request.params as { id?: string };
    const id = params.id ?? '';
    if (!uuidSchema.safeParse(id).success) {
      return reply.code(400).send(errorBody('VALIDATION_ERROR', 'Bağlama isteği kimliği geçersiz.'));
    }
    const row = store.getLinkRequest(session.userId, id);
    if (!row || row.expires_at < Date.now()) {
      if (row) store.deleteLinkRequest(session.userId, id);
      return reply
        .code(404)
        .send(errorBody('LINK_REQUEST_NOT_FOUND', 'Bağlama isteği bulunamadı veya süresi dolmuş.'));
    }
    return {
      request: {
        id: row.id,
        requesterDeviceId: row.requester_device_id,
        publicKey: row.requester_public_key,
        packet: row.packet,
        expiresAt: row.expires_at,
      },
    };
  });

  app.post(
    '/api/devices/link/requests/:id/packet',
    { config: authRateLimit },
    async (request, reply) => {
      const session = await requireDevice(request, reply);
      if (!session) return;
      const approver = store.getDeviceRow(session.userId, session.deviceId);
      if (!approver || approver.registration_id === null || !approver.identity_key) {
        return reply
          .code(409)
          .send(errorBody('DEVICE_NOT_LINKED', 'Cihaz aktarımı yalnızca bağlı bir cihazdan yapılabilir.'));
      }
      const body = parseWith(linkPacketBodySchema, request.body, reply);
      if (!body) return;
      const params = request.params as { id?: string };
      const id = params.id ?? '';
      if (!uuidSchema.safeParse(id).success) {
        return reply.code(400).send(errorBody('VALIDATION_ERROR', 'Bağlama isteği kimliği geçersiz.'));
      }
      const row = store.getLinkRequest(session.userId, id);
      if (!row || row.expires_at < Date.now()) {
        return reply
          .code(404)
          .send(errorBody('LINK_REQUEST_NOT_FOUND', 'Bağlama isteği bulunamadı veya süresi dolmuş.'));
      }
      if (row.requester_device_id === session.deviceId) {
        return reply
          .code(400)
          .send(errorBody('CANNOT_APPROVE_OWN_REQUEST', 'Kendi cihazınızın bağlama isteğini onaylayamazsınız.'));
      }
      if (row.packet !== null) {
        return reply.code(409).send(errorBody('LINK_ALREADY_COMPLETED', 'Bu bağlama isteği zaten tamamlandı.'));
      }
      const stored = store.storeLinkPacket(session.userId, id, body.packet);
      if (!stored) {
        return reply.code(409).send(errorBody('LINK_ALREADY_COMPLETED', 'Bu bağlama isteği zaten tamamlandı.'));
      }
      return { ok: true };
    },
  );

  app.delete('/api/devices/link/requests/:id', { config: authRateLimit }, async (request, reply) => {
    const session = await requireDevice(request, reply);
    if (!session) return;
    const params = request.params as { id?: string };
    const id = params.id ?? '';
    if (uuidSchema.safeParse(id).success) store.deleteLinkRequest(session.userId, id);
    return { ok: true };
  });

  app.put('/api/devices/me/keys', async (request, reply) => {
    const session = await requireDevice(request, reply);
    if (!session) return;
    const { userId, deviceId } = session;
    const body = parseWith(keyUploadSchema, request.body, reply);
    if (!body) return;
    if (body.identity === null || typeof body.identity !== 'object' || Array.isArray(body.identity)) {
      return reply.code(400).send(errorBody('VALIDATION_ERROR', 'Kimlik anahtarı nesnesi geçersiz.'));
    }
    if (JSON.stringify(body.identity).length > 16_384) {
      return reply.code(400).send(errorBody('VALIDATION_ERROR', 'Kimlik anahtarı çok büyük.'));
    }
    const payload: KeyUploadPayload = {
      registrationId: body.registrationId,
      identity: body.identity,
      ecSignedPreKey: body.ecSignedPreKey,
      ecOneTimePreKeys: body.ecOneTimePreKeys,
      kemOneTimePreKeys: body.kemOneTimePreKeys,
      kemLastResortPreKey: body.kemLastResortPreKey ?? null,
    };
    const counts = store.storeDeviceKeys(userId, deviceId, payload);
    return { ok: true, counts };
  });

  app.get('/api/devices/me/prekeys', async (request, reply) => {
    const session = await requireDevice(request, reply);
    if (!session) return;
    return store.preKeyStatus(session.userId, session.deviceId);
  });

  app.post(
    '/api/devices/me/one-time-prekeys',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const session = await requireDevice(request, reply);
      if (!session) return;
      const { userId, deviceId } = session;
      const body = parseWith(oneTimePreKeyUploadSchema, request.body, reply);
      if (!body) return;
      const payload: OneTimePreKeyUploadPayload = {
        ecOneTimePreKeys: body.ecOneTimePreKeys,
        kemOneTimePreKeys: body.kemOneTimePreKeys,
      };
      try {
        const counts = store.storeOneTimePreKeys(userId, deviceId, payload);
        return { ok: true, counts, status: store.preKeyStatus(userId, deviceId) };
      } catch (error) {
        if (error instanceof Error && error.message === 'DEVICE_NOT_FOUND') {
          return reply.code(409).send(errorBody('DEVICE_REPLACED', 'Bu cihaz artık etkin değil.'));
        }
        throw error;
      }
    },
  );

  app.post(
    '/api/devices/me/push-token',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const session = await requireDevice(request, reply);
      if (!session) return;
      const { userId, deviceId } = session;
      const body = parseWith(pushTokenBodySchema, request.body, reply);
      if (!body) return;
      const payload: PushTokenRegistration = { token: body.token, provider: body.provider };
      try {
        const result = store.registerPushToken(userId, deviceId, payload);
        return { ok: true, updatedAt: result.updatedAt };
      } catch (error) {
        if (error instanceof Error && error.message === 'DEVICE_NOT_FOUND') {
          return reply.code(409).send(errorBody('DEVICE_REPLACED', 'Bu cihaz artık etkin değil.'));
        }
        throw error;
      }
    },
  );

  app.delete('/api/devices/me/push-token', async (request, reply) => {
    const session = await requireDevice(request, reply);
    if (!session) return;
    return { ok: true, removed: store.removePushToken(session.userId, session.deviceId) };
  });

  // -------------------------------------------------------------- messages

  // ----------------------------------------------------------- attachments

  app.post(
    '/api/attachments',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      bodyLimit: MAX_ATTACHMENT_BYTES + 1024,
    },
    async (request, reply) => {
      const userId = await requireUser(request, reply);
      if (!userId) return;
      const data = request.body;
      if (!Buffer.isBuffer(data)) {
        return reply
          .code(400)
          .send(errorBody('INVALID_ATTACHMENT', 'Ek gövdesi application/octet-stream olmalı.'));
      }
      if (data.length === 0) {
        return reply.code(400).send(errorBody('EMPTY_ATTACHMENT', 'Boş dosya yüklenemez.'));
      }
      if (data.length > MAX_ATTACHMENT_BYTES) {
        return reply
          .code(413)
          .send(errorBody('ATTACHMENT_TOO_LARGE', 'Dosya izin verilen boyuttan büyük.'));
      }
      const sha256 = createHash('sha256').update(data).digest('hex');
      const attachment = store.createAttachment({
        id: randomUUID(),
        ownerUserId: userId,
        ciphertext: data,
        sha256,
      });
      return reply.code(201).send({
        attachment: {
          id: attachment.id,
          sizeBytes: attachment.sizeBytes,
          sha256: attachment.sha256,
          createdAt: attachment.createdAt,
        },
      });
    },
  );

  app.get(
    '/api/attachments/:id',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const userId = await requireUser(request, reply);
      if (!userId) return;
      const params = request.params as { id?: string };
      if (!params.id || !uuidSchema.safeParse(params.id).success) {
        return reply.code(404).send(errorBody('ATTACHMENT_NOT_FOUND', 'Ek bulunamadı.'));
      }
      const attachment = store.getAttachmentForUser(params.id, userId);
      if (!attachment) {
        return reply.code(404).send(errorBody('ATTACHMENT_NOT_FOUND', 'Ek bulunamadı.'));
      }
      return reply
        .header('Content-Type', 'application/octet-stream')
        .header('Content-Length', String(attachment.sizeBytes))
        .header('X-Content-SHA256', attachment.sha256)
        .header('Cache-Control', 'private, no-store')
        .send(Buffer.from(attachment.ciphertext));
    },
  );

  app.post('/api/messages', { config: messageRateLimit }, async (request, reply) => {
    const session = await requireDevice(request, reply);
    if (!session) return;
    const { userId, deviceId } = session;
    const body = parseWith(messageBodySchema, request.body, reply);
    if (!body) return;
    if (body.recipientUserId === userId) {
      // Kendi diğer cihazına şifreli kopya (gönderilen mesaj senkronu) serbesttir;
      // aynı cihaza kendine mesaj göndermek reddedilir.
      if (body.recipientDeviceId === deviceId) {
        return reply.code(400).send(errorBody('SELF_MESSAGE_NOT_SUPPORTED', 'Kendinize mesaj gönderilemez.'));
      }
    }
    if (!store.findUserById(body.recipientUserId)) {
      return reply.code(404).send(errorBody('USER_NOT_FOUND', 'Alıcı bulunamadı.'));
    }
    const recipientDevice = store.getDeviceRow(body.recipientUserId, body.recipientDeviceId);
    if (!recipientDevice || recipientDevice.registration_id === null || !recipientDevice.identity_key) {
      return reply.code(404).send(
        errorBody('RECIPIENT_KEYS_UNAVAILABLE', 'Alıcının bu cihazı için şifreleme anahtarı yok.'),
      );
    }
    if (body.attachmentId) {
      const owner = store.getAttachmentOwner(body.attachmentId);
      if (!owner) {
        return reply.code(404).send(errorBody('ATTACHMENT_NOT_FOUND', 'Ek bulunamadı veya süresi dolmuş.'));
      }
      if (owner !== userId) {
        return reply.code(403).send(errorBody('ATTACHMENT_NOT_OWNED', 'Bu ek bu hesaba ait değil.'));
      }
    }
    const { envelope, duplicate } = store.createEnvelope({
      senderUserId: userId,
      senderDeviceId: deviceId,
      recipientUserId: body.recipientUserId,
      recipientDeviceId: body.recipientDeviceId,
      clientMessageId: body.clientMessageId,
      ciphertext: body.ciphertext,
    });
    if (body.attachmentId) {
      // Alıcının tüm cihazları (ve gönderenin kendi diğer cihazları) eki indirebilir.
      store.grantAttachment(body.attachmentId, body.recipientUserId);
    }
    if (!duplicate) {
      const deliveredToSocket = realtime.notifyMessage(
        envelope.recipientUserId,
        envelope.recipientDeviceId,
        envelope,
      );
      // Alıcı çevrimiçi değilse içeriksiz push dene. Push hatası mesaj
      // teslimini etkilemez; zarf bekleyen kuyrukta kalır.
      // Kendi cihazlarına giden senkron kopyaları push tetiklemez.
      if (deliveredToSocket === 0 && envelope.recipientUserId !== envelope.senderUserId) {
        try {
          const pushResult = await sendNewMessagePush(store, pushProvider, envelope);
          if (pushResult.failureCount > 0) {
            request.log.warn(
              { failureCount: pushResult.failureCount, errors: pushResult.errors.slice(0, 3) },
              'Push bildirimi tamamlanamadı',
            );
          }
        } catch (error) {
          request.log.error({ err: error }, 'Push bildirimi sırasında beklenmeyen hata');
        }
      }
    }
    return reply.code(duplicate ? 200 : 201).send({ envelope });
  });

  app.get('/api/messages/pending', async (request, reply) => {
    const session = await requireDevice(request, reply);
    if (!session) return;
    return { envelopes: store.listPending(session.userId, session.deviceId) };
  });

  app.post('/api/messages/:id/delivered', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    const params = request.params as { id?: string };
    if (!params.id) return reply.code(400).send(errorBody('VALIDATION_ERROR', 'Mesaj kimliği gerekli.'));
    const result = store.markDelivered(params.id, userId);
    if (!result.envelope) {
      return reply.code(404).send(errorBody('MESSAGE_NOT_FOUND', 'Mesaj bulunamadı.'));
    }
    for (const event of result.events) realtime.notifyReceipt(result.envelope.senderUserId, event);
    return { ok: true };
  });

  app.post('/api/messages/:id/read', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    const params = request.params as { id?: string };
    if (!params.id) return reply.code(400).send(errorBody('VALIDATION_ERROR', 'Mesaj kimliği gerekli.'));
    const result = store.markRead(params.id, userId);
    if (!result.envelope) {
      return reply.code(404).send(errorBody('MESSAGE_NOT_FOUND', 'Mesaj bulunamadı.'));
    }
    for (const event of result.events) realtime.notifyReceipt(result.envelope.senderUserId, event);
    return { ok: true };
  });

  app.get('/api/receipts', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    const query = request.query as { since?: string };
    const since = Number(query.since ?? 0);
    if (!Number.isInteger(since) || since < 0) {
      return reply.code(400).send(errorBody('VALIDATION_ERROR', 'since parametresi geçersiz.'));
    }
    return { events: store.listReceipts(userId, since) };
  });

  // ------------------------------------------------------------ realtime

  app.post('/api/ws-ticket', async (request, reply) => {
    const session = await requireDevice(request, reply);
    if (!session) return;
    const ticket = tickets.issue(session.userId, session.deviceId);
    return { ticket };
  });
}
