import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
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
if (!CHROME) {
  throw new Error('Chrome bulunamadı. CHROME_PATH ortam değişkeniyle tarayıcı yolunu belirtin.');
}
const SHOTS = 'docs/screenshots';
const EVIDENCE = 'docs/e2e-evidence.json';
await mkdir(SHOTS, { recursive: true });
await mkdir('data', { recursive: true });

const t0 = Date.now();
const log = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
log('Chrome başlatıldı');

const errors = [];
const messageRequests = [];
let accountDeleted = false;

async function newPage(label, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport, locale: 'tr-TR' });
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
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/messages')) {
      messageRequests.push({ label, body: request.postData() ?? '' });
    }
  });
  return { context, page };
}

async function waitOnline(page) {
  await page.waitForFunction(() => !document.querySelector('.connection-strip'), null, { timeout: 20_000 });
}

async function register(page, { name, email, password }) {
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
  log(`${name} kaydoldu ve çevrimiçi`);
}

const alice = await newPage('alice');
const bob = await newPage('bob');
const runId = Date.now().toString(36);

// 1) Giriş ekranı görseli
await alice.page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
await alice.page.waitForSelector('.auth-card');
await alice.page.getByRole('tab', { name: 'Hesap oluştur' }).click();
await alice.page.waitForTimeout(400);
await alice.page.screenshot({ path: `${SHOTS}/01-giris.png` });
log('giriş ekranı görüntülendi');

// 2) Kayıtlar
const password = 'sirdas-test-parola-2026';
await register(alice.page, { name: 'Alice', email: `alice.${runId}@sirdas.test`, password });
await alice.page.waitForTimeout(600);
await alice.page.screenshot({ path: `${SHOTS}/02-bos-sohbet.png` });

await register(bob.page, { name: 'Bob', email: `bob.${runId}@sirdas.test`, password });

// 3) Alice kişi listesini yeniler ve Bob'u görür
await alice.page.getByRole('button', { name: 'Kişileri yenile' }).click();
await alice.page.locator('.contact-name', { hasText: 'Bob' }).waitFor({ timeout: 10_000 });
log('Alice kişi listesinde Bob göründü');

// 4) Alice -> Bob
await alice.page.locator('.contact-row', { hasText: 'Bob' }).click();
await alice.page.locator('.chat-peer strong', { hasText: 'Bob' }).waitFor();
const firstMessage = 'Merhaba Bob! Bu mesaj uçtan uca şifreli. 🔐';
await alice.page.getByLabel('Mesaj').fill(firstMessage);
await alice.page.getByLabel('Mesaj').press('Enter');
await alice.page.locator('.bubble.out .bubble-text', { hasText: firstMessage }).waitFor({ timeout: 15_000 });
log('Alice ilk şifreli mesajı gönderdi');

// 5) Bob mesajı alır (okunmamış sayacı ile)
await bob.page.locator('.contact-name', { hasText: 'Alice' }).waitFor({ timeout: 10_000 });
await bob.page.locator('.contact-row', { hasText: 'Alice' }).locator('.unread-badge').waitFor({ timeout: 15_000 });
log('Bob mesajı aldı, okunmamış rozeti göründü');
await bob.page.locator('.contact-row', { hasText: 'Alice' }).click();
await bob.page.locator('.bubble.in .bubble-text', { hasText: firstMessage }).waitFor({ timeout: 15_000 });
log('Bob mesajı çözdü');
await bob.page.waitForTimeout(500);
await bob.page.screenshot({ path: `${SHOTS}/04-bob-sohbet.png` });

// 6) Alice tarafında okundu tikinin gelmesi
await alice.page.locator('.bubble.out .message-status.read').waitFor({ timeout: 15_000 });
log('Alice tarafında çift mavi tik (okundu) göründü');

// 7) Bob -> Alice
const reply = 'Merhaba Alice! Mesajını aldım, gayet net. ✨';
await bob.page.getByLabel('Mesaj').fill(reply);
await bob.page.getByLabel('Gönder').click();
await bob.page.locator('.bubble.out .bubble-text', { hasText: reply }).waitFor({ timeout: 15_000 });
await alice.page.locator('.bubble.in .bubble-text', { hasText: reply }).waitFor({ timeout: 15_000 });
await alice.page.locator('.bubble.out .message-status.read').waitFor({ timeout: 15_000 });
await bob.page.locator('.bubble.out .message-status.read').waitFor({ timeout: 15_000 });
log('Bob yanıtı Alice’e ulaştı; karşılıklı okundu tikleri doğrulandı');
await alice.page.waitForTimeout(500);
await alice.page.screenshot({ path: `${SHOTS}/03-alice-sohbet.png` });

// 8) Sayfa yenileme: oturum, cihaz kimliği ve geçmiş korunmalı
await bob.page.reload({ waitUntil: 'domcontentloaded' });
await bob.page.locator('.app-shell').waitFor({ state: 'visible', timeout: 30_000 });
await waitOnline(bob.page);
await bob.page.locator('.contact-row', { hasText: 'Alice' }).click();
await bob.page.locator('.bubble.in .bubble-text', { hasText: firstMessage }).waitFor({ timeout: 15_000 });
await bob.page.locator('.bubble.out .bubble-text', { hasText: reply }).waitFor({ timeout: 15_000 });
log('Bob sayfayı yeniledi; geçmiş ve cihaz kimliği korundu');

const secondMessage = 'İkinci mesaj: sayfa yenilendikten sonra da şifreli akış devam ediyor.';
await alice.page.getByLabel('Mesaj').fill(secondMessage);
await alice.page.getByLabel('Mesaj').press('Enter');
await bob.page.locator('.bubble.in .bubble-text', { hasText: secondMessage }).waitFor({ timeout: 15_000 });
log('Yenileme sonrası yeni şifreli mesaj ulaştı');

// 9) Mobil görünüm
await alice.page.setViewportSize({ width: 390, height: 844 });
await alice.page.waitForTimeout(500);
await alice.page.screenshot({ path: `${SHOTS}/05-mobil-sohbet.png` });
await alice.page.getByRole('button', { name: 'Kişi listesine dön' }).click();
await alice.page.waitForTimeout(400);
await alice.page.screenshot({ path: `${SHOTS}/06-mobil-liste.png` });
log('mobil ekran görüntüleri alındı');

// 10) Ağ üzerinde düz metin olmadığını doğrula
assert.ok(messageRequests.length >= 3, 'mesaj istekleri kaydedilmeli');
for (const entry of messageRequests) {
  assert.ok(!entry.body.includes('Merhaba Bob'), `düz metin istekte: ${entry.label}`);
  assert.ok(!entry.body.includes('Merhaba Alice'), `düz metin istekte: ${entry.label}`);
  assert.ok(!entry.body.includes('İkinci mesaj'), `düz metin istekte: ${entry.label}`);
  const parsed = JSON.parse(entry.body);
  assert.equal(typeof parsed.ciphertext, 'string');
  assert.ok(parsed.ciphertext.length > 100);
}
log(`${messageRequests.length} mesaj isteğinde düz metin yok; yalnızca şifreli metin var`);

// 11) Tarayıcıdaki yerel veritabanları
const databases = await alice.page.evaluate(async () => {
  if (!indexedDB.databases) return [];
  const list = await indexedDB.databases();
  return list.map((item) => item.name).filter(Boolean);
});
log('Alice IndexedDB:', databases.join(', '));
assert.ok(databases.some((name) => /signal-protocol/i.test(name)), 'Sinyal protokolü deposu bulunmalı');
assert.ok(databases.includes('sirdas-local'), 'yerel sohbet geçmişi deposu bulunmalı');

// 12) Hesap silme: modal, doğru parola, giriş ekranına dönüş ve sunucudan silinme
await alice.page.setViewportSize({ width: 1440, height: 900 });
await alice.page.waitForTimeout(350);
await alice.page.getByRole('button', { name: 'Hesabı sil' }).click();
await alice.page.locator('.delete-card').waitFor({ timeout: 10_000 });
await alice.page.locator('.delete-field input').fill(password);
await alice.page.getByRole('button', { name: 'Hesabı kalıcı olarak sil' }).click();
await alice.page.locator('.auth-card').waitFor({ timeout: 20_000 });
accountDeleted = true;
log('Hesap silindi; arayüz giriş ekranına döndü');

const loginAfterDelete = await fetch(`${API_URL}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: `alice.${runId}@sirdas.test`, password }),
});
assert.equal(loginAfterDelete.status, 401, 'silinen hesapla giriş yapılamamalı');
log('Silinen hesapla API girişi 401 döndü');

await writeFile(
  EVIDENCE,
  JSON.stringify(
    {
      messageRequests: messageRequests.length,
      requestBodies: messageRequests.map((entry) => {
        const body = JSON.parse(entry.body);
        return {
          sender: entry.label,
          recipientUserId: body.recipientUserId,
          clientMessageId: body.clientMessageId,
          ciphertextLength: body.ciphertext.length,
          ciphertextPrefix: body.ciphertext.slice(0, 40),
          containsPlaintext: /Merhaba|İkinci/.test(entry.body),
        };
      }),
      indexedDb: databases,
      accountDeleted,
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
log('TÜM TARAYICI TESTLERİ GEÇTİ');
await browser.close();
