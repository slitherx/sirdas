import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { Store } from './store.js';

// Geliştirmede isteğe bağlı .env dosyalarını yükle (apps/server veya depo kökü).
for (const candidate of ['.env', '../../.env']) {
  try {
    process.loadEnvFile(candidate);
  } catch {
    // dosya yoksa yoksay
  }
}

const config = loadConfig();
const db = openDatabase(config.databasePath);
const store = new Store(db);
const { app, realtime } = await buildApp({ config, store, logger: true });

function runCleanup(): void {
  try {
    const result = store.cleanupExpired(config.envelopeRetentionDays, config.attachmentRetentionDays);
    if (result.envelopes > 0 || result.tokens > 0 || result.attachments > 0) {
      app.log.info(result, 'Süresi dolan zarflar / oturumlar temizlendi');
    }
  } catch (error) {
    app.log.error({ err: error }, 'Temizlik görevi başarısız');
  }
}

runCleanup();
const cleanupTimer = setInterval(runCleanup, 60 * 60 * 1000);
cleanupTimer.unref();

try {
  await app.listen({ host: config.host, port: config.port });
  app.log.info(`Sırdaş API hazır: http://${config.host}:${config.port}`);
} catch (error) {
  app.log.error({ err: error }, 'Sunucu başlatılamadı');
  db.close();
  process.exit(1);
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(cleanupTimer);
  app.log.info({ signal }, 'Sunucu kapatılıyor');
  try {
    realtime.close();
    await app.close();
  } finally {
    try {
      db.close();
    } catch {
      // yoksay
    }
    process.exit(0);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
