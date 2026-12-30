import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const APP_URL = process.env.E2E_APP_URL ?? 'http://127.0.0.1:4173/';
const API_URL = (process.env.E2E_API_URL ?? 'http://127.0.0.1:4000').replace(/\/+$/, '');
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((candidate) => existsSync(candidate));
if (!CHROME) throw new Error('Chrome bulunamadı. CHROME_PATH ayarlayın.');
const SHOTS = 'docs/screenshots';
const EVIDENCE = 'docs/data-export-e2e-evidence.json';
const DOWNLOAD_PATH = 'data/e2e-verilerim.json';
await mkdir(SHOTS, { recursive: true });
await mkdir('data', { recursive: true });

const t0 = Date.now();
const log = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);
const password = 'sirdas-test-parola-2026';
const runId = Date.now().toString(36);
const aliceEmail = `alice.export.${runId}@sirdas.test`;
const bobEmail = `bob.export.${runId}@sirdas.test`;
const messageText = 'Veri dışa aktarımı testi için gönderilen özel mesaj.';
const errors = [];

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
log('Chrome başlatıldı');

async function newPage(label) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'tr-TR',
    acceptDownloads: true,
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    errors.push(`${label} pageerror: ${error.message}`);
    log('PAGEERROR', label, error.message);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const text = message.text();
      errors.push(`${label} console: ${text}`);
      log('CONSOLE ERROR', label, text.slice(0, 300));
    }
  });
  return { context, page };
}

async function waitOnline(page) {
  await page.waitForFunction(() => !document.querySelector('.connection-strip'), null, { timeout: 20_000 });
}

async function register(page, { name, email }) {
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.auth-card');
  await page.getByRole('tab', { name: 'Hesap oluştur' }).click();
  await page.getByLabel('Görünen ad').fill(name);
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Şifre').fill(password);
  await page.getByRole('button', { name: 'Hesabı oluştur' }).click();
  await page.locator('.app-shell').waitFor({ state: 'visible', timeout: 45_000 });
  await page.locator('.self-text strong', { hasText: name }).waitFor({ timeout: 15_000 });
  await waitOnline(page);
}

// 1) Web ve API güvenlik başlıkları.
const webResponse = await fetch(APP_URL);
const webHeaders = webResponse.headers;
const webCsp = webHeaders.get('content-security-policy') ?? '';
assert.equal(webHeaders.get('x-content-type-options'), 'nosniff');
assert.equal(webHeaders.get('x-frame-options'), 'DENY');
assert.equal(webHeaders.get('referrer-policy'), 'no-referrer');
assert.match(webCsp, /default-src 'self'/);
assert.match(webCsp, /frame-ancestors 'none'/);
assert.match(webCsp, /script-src 'self'/);
const apiResponse = await fetch(`${API_URL}/api/health`);
const apiHeaders = apiResponse.headers;
assert.equal(apiHeaders.get('x-content-type-options'), 'nosniff');
assert.equal(apiHeaders.get('x-frame-options'), 'DENY');
assert.equal(apiHeaders.get('referrer-policy'), 'no-referrer');
assert.equal(apiHeaders.get('cache-control'), 'no-store');
assert.match(apiHeaders.get('content-security-policy') ?? '', /default-src 'none'/);
log('Web ve API güvenlik başlıkları / CSP doğrulandı');

// 2) İki kullanıcı, bir mesaj ve okundu makbuzu.
const alice = await newPage('alice');
const bob = await newPage('bob');
await register(alice.page, { name: 'Alice', email: aliceEmail });
await register(bob.page, { name: 'Bob', email: bobEmail });
await alice.page.getByRole('button', { name: 'Kişileri yenile' }).click();
await alice.page.locator('.contact-name', { hasText: 'Bob' }).waitFor({ timeout: 10_000 });
await bob.page.getByRole('button', { name: 'Kişileri yenile' }).click();
await bob.page.locator('.contact-name', { hasText: 'Alice' }).waitFor({ timeout: 10_000 });
await alice.page.locator('.contact-row', { hasText: 'Bob' }).click();
await alice.page.locator('.chat-peer strong', { hasText: 'Bob' }).waitFor({ timeout: 10_000 });
await bob.page.locator('.contact-row', { hasText: 'Alice' }).click();
await bob.page.locator('.chat-peer strong', { hasText: 'Alice' }).waitFor({ timeout: 10_000 });
await alice.page.getByLabel('Mesaj').fill(messageText);
await alice.page.getByLabel('Mesaj').press('Enter');
await bob.page.locator('.bubble.in .bubble-text', { hasText: messageText }).waitFor({ timeout: 20_000 });
await alice.page.locator('.bubble.out .message-status.read').waitFor({ timeout: 15_000 });
log('Mesaj iletildi ve okundu makbuzu oluştu');

// 3) Alice "Verilerim" modalından veri dosyasını indirir.
await alice.page.getByRole('button', { name: 'Verilerim' }).click();
await alice.page.locator('.delete-card').waitFor({ timeout: 10_000 });
assert.ok(
  (await alice.page.locator('.delete-card').innerText()).includes('JSON'),
  'modal veri dışa aktarımını açıklamalı',
);
await alice.page.getByLabel('Onaylamak için şifrenizi girin').fill(password);
const [download] = await Promise.all([
  alice.page.waitForEvent('download'),
  alice.page.getByRole('button', { name: 'Verilerimi indir' }).click(),
]);
assert.match(download.suggestedFilename(), /^sirdas-verilerim-\d{4}-\d{2}-\d{2}\.json$/);
await download.saveAs(DOWNLOAD_PATH);
await alice.page.getByText('Veri dosyanız indirildi.').waitFor({ timeout: 10_000 });
await alice.page.screenshot({ path: `${SHOTS}/25-verilerim.png` });
await alice.page.getByRole('button', { name: 'Kapat', exact: true }).click();

const exported = JSON.parse(await readFile(DOWNLOAD_PATH, 'utf8'));
assert.equal(exported.formatVersion, 1);
assert.equal(exported.profile.email, aliceEmail);
assert.equal(exported.profile.displayName, 'Alice');
assert.equal(exported.profile.emailVerified, true);
assert.ok(exported.devices.length >= 1, 'cihaz kaydı olmalı');
const envelope = exported.envelopeMetadata.find(
  (item) => typeof item.clientMessageId === 'string' && item.direction === 'out',
);
assert.ok(envelope, 'gönderilen mesajın üst verisi olmalı');
assert.ok(envelope.readAt, 'okundu zamanı görünmeli');
assert.ok(
  exported.receiptEvents.some(
    (event) => event.clientMessageId === envelope.clientMessageId && event.status === 'read',
  ),
  'okundu makbuzu dışa aktarımda olmalı',
);
assert.ok(exported.sessions.length >= 1, 'oturum üst verisi olmalı');
assert.ok(Array.isArray(exported.notes) && exported.notes.length >= 3);
const exportText = JSON.stringify(exported);
for (const forbidden of [
  'scrypt$',
  'passwordHash',
  'tokenHash',
  'refreshToken',
  messageText,
  password,
]) {
  assert.ok(!exportText.includes(forbidden), `dışa aktarımda sızdırılmamalı: ${forbidden}`);
}
assert.ok(!('ciphertext' in envelope), 'şifreli metin dışa aktarılmamalı');
log('Veri dosyası indirildi; profil, cihaz, mesaj/makbuz üst verisi var; sır veya mesaj içeriği yok');

// 4) Yanlış parola API'de 401 döner; başarılı yanıt no-store ile gelir.
const aliceTokens = JSON.parse(await alice.page.evaluate(() => localStorage.getItem('sirdas.tokens')));
const wrong = await fetch(`${API_URL}/api/account/export`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aliceTokens.accessToken}` },
  body: JSON.stringify({ password: 'yanlis-parola-123' }),
});
assert.equal(wrong.status, 401);
assert.equal((await wrong.json()).error, 'INVALID_PASSWORD');
const correct = await fetch(`${API_URL}/api/account/export`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aliceTokens.accessToken}` },
  body: JSON.stringify({ password }),
});
assert.equal(correct.status, 200);
assert.equal(correct.headers.get('cache-control'), 'no-store');
const correctBody = await correct.json();
assert.equal(correctBody.export.profile.email, aliceEmail);
log('Yanlış parola 401; başarılı dışa aktarım Cache-Control: no-store döndü');

await writeFile(
  EVIDENCE,
  JSON.stringify(
    {
      timestamp: new Date().toISOString(),
      platform: 'web (gerçek Chrome, iki kullanıcı)',
      appUrl: APP_URL,
      webSecurityHeaders: {
        xContentTypeOptions: webHeaders.get('x-content-type-options'),
        xFrameOptions: webHeaders.get('x-frame-options'),
        referrerPolicy: webHeaders.get('referrer-policy'),
        cspHasSelf: /default-src 'self'/.test(webCsp),
        cspFrameAncestorsNone: /frame-ancestors 'none'/.test(webCsp),
      },
      apiSecurityHeaders: {
        xContentTypeOptions: apiHeaders.get('x-content-type-options'),
        xFrameOptions: apiHeaders.get('x-frame-options'),
        referrerPolicy: apiHeaders.get('referrer-policy'),
        cacheControl: apiHeaders.get('cache-control'),
        cspDefaultNone: /default-src 'none'/.test(apiHeaders.get('content-security-policy') ?? ''),
      },
      export: {
        filenamePattern: 'sirdas-verilerim-YYYY-MM-DD.json',
        formatVersion: exported.formatVersion,
        profileEmailMatches: true,
        devices: exported.devices.length,
        envelopeMetadata: exported.envelopeMetadata.length,
        receiptEvents: exported.receiptEvents.length,
        sessions: exported.sessions.length,
        notes: exported.notes.length,
        containsSecretsOrPlaintext: false,
        cacheControlOnResponse: correct.headers.get('cache-control'),
      },
      wrongPasswordStatus: wrong.status,
      consoleErrors: errors,
    },
    null,
    2,
  ),
);

if (errors.length > 0) {
  log('Tarayıcı hataları:', JSON.stringify(errors, null, 2));
}
assert.equal(errors.length, 0, 'tarayıcı konsolunda hata olmamalı');
log('VERİ DIŞA AKTARIMI VE GÜVENLİK BAŞLIKLARI E2E TESTİ GEÇTİ');
await browser.close();
