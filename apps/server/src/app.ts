import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { MAX_ATTACHMENT_BYTES } from '@sirdas/shared';
import type { AppConfig } from './config.js';
import { createEmailProvider, type EmailProvider } from './email.js';
import { createPushProvider, type PushProvider } from './push.js';
import { registerRoutes } from './routes.js';
import type { Store } from './store.js';
import { RealtimeHub, WsTicketStore } from './ws.js';

export interface BuildAppOptions {
  config: AppConfig;
  store: Store;
  logger?: boolean;
  pushProvider?: PushProvider;
  emailProvider?: EmailProvider;
}

export interface BuiltApp {
  app: FastifyInstance;
  realtime: RealtimeHub;
  tickets: WsTicketStore;
}

export async function buildApp(options: BuildAppOptions): Promise<BuiltApp> {
  const { config, store } = options;
  const app = Fastify({
    logger: options.logger
      ? {
          level: 'info',
          redact: ['req.headers.authorization', 'req.headers.cookie'],
        }
      : false,
    bodyLimit: 512 * 1024,
    trustProxy: config.trustProxy,
  });

  // Şifreli ek yükleme: yalnızca /api/attachments için ham ikili gövde (opak blob).
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: MAX_ATTACHMENT_BYTES + 1024 },
    (_request, body, done) => {
      done(null, body);
    },
  );

  await app.register(cors, {
    origin: config.webOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Sirdas-Device'],
    maxAge: 600,
  });
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: () => ({
      error: 'RATE_LIMITED',
      message: 'Çok fazla istek gönderildi; lütfen biraz bekleyin.',
    }),
  });

  // API yanıtları için sıkı güvenlik başlıkları. API yalnızca JSON/ikili veri
  // döndürür; hiçbir belge/script çalıştırmaz. HSTS yalnızca üretimde eklenir.
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    reply.header(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    if (config.isProduction) {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (!reply.getHeader('cache-control')) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  const tickets = new WsTicketStore();
  const realtime = new RealtimeHub(store);
  realtime.attach(app.server, (ticket) => tickets.consume(ticket));
  const pushProvider = options.pushProvider ?? createPushProvider(config);
  const emailProvider = options.emailProvider ?? createEmailProvider(config);

  app.addHook('onSend', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  await registerRoutes(app, { config, store, realtime, tickets, pushProvider, emailProvider });

  app.setNotFoundHandler((_request, reply) => {
    return reply.code(404).send({ error: 'NOT_FOUND', message: 'Kaynak bulunamadı.' });
  });

  app.setErrorHandler((error, request, reply) => {
    const candidate = (error as { statusCode?: unknown }).statusCode;
    const statusCode = typeof candidate === 'number' ? candidate : 500;
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'Beklenmeyen sunucu hatası');
    }
    if (statusCode === 429) {
      return reply.code(429).send({
        error: 'RATE_LIMITED',
        message: 'Çok fazla istek gönderildi; lütfen biraz bekleyin.',
      });
    }
    if (statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send({
        error: 'BAD_REQUEST',
        message: 'İstek işlenemedi.',
      });
    }
    return reply.code(500).send({
      error: 'INTERNAL_ERROR',
      message: 'Beklenmeyen bir hata oluştu.',
    });
  });

  app.addHook('onClose', async () => {
    realtime.close();
  });

  return { app, realtime, tickets };
}
