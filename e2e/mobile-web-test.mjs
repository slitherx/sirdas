import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const APP_URL = process.env.E2E_MOBILE_APP_URL ?? 'http://127.0.0.1:4180/';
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
const EVIDENCE = 'docs/mobile-e2e-evidence.json';
await mkdir(SHOTS, { recursive: true });
await mkdir('docs', { recursive: true });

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

async function newPage(label) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'tr-TR' });
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    errors.push(`${label} pageerror: ${error.message}`);
    log('PAGEERROR', label, error.message);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const text = message.text();
      errors.push(`${label} console: ${text}`);
      log('CONSOLE ERROR', label, text.slice(0, 400));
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
  await page.waitForFunction(() => !document.querySelector('[data-testid="connection-strip"]'), null, {
    timeout: 25_000,
  });
}

async function register(page, { name, email, password }) {
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('tab-register').waitFor({ timeout: 30_000 });
  await page.getByTestId('tab-register').click();
  await page.getByTestId('input-name').fill(name);
  await page.getByTestId('input-email').fill(email);
  await page.getByTestId('input-password').fill(password);
  await page.getByTestId('auth-submit').click();
  await page.getByTestId('logout-button').waitFor({ state: 'visible', timeout: 60_000 });
  await waitOnline(page);
  log(`${name} kaydoldu ve çevrimiçi (mobil istemci)`);
}

const alice = await newPage('alice');
const bob = await newPage('bob');
const runId = Date.now().toString(36);

// 1) Giriş ekranı görseli
await alice.page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
await alice.page.getByTestId('tab-register').waitFor({ timeout: 30_000 });
await alice.page.getByTestId('tab-register').click();
await alice.page.waitForTimeout(500);
await alice.page.screenshot({ path: `${SHOTS}/07-mobil-expo-giris.png` });
log('mobil giriş ekranı görüntülendi');

// 2) Kayıtlar
const password = 'sirdas-mobil-parola-2026';
await register(alice.page, { name: 'Alice', email: `alice.mob.${runId}@sirdas.test`, password });
await bob.page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
await bob.page.getByTestId('tab-register').waitFor({ timeout: 30_000 });
await register(bob.page, { name: 'Bob', email: `bob.mob.${runId}@sirdas.test`, password });

// 3) Alice kişileri yeniler, Bob'a girer
await alice.page.getByTestId('refresh-contacts').click();
const bobRow = alice.page.getByTestId('contact-row').filter({ hasText: 'Bob' });
await bobRow.waitFor({ timeout: 10_000 });
await bobRow.click();
await alice.page.getByTestId('message-input').waitFor({ timeout: 10_000 });

// 4) Alice -> Bob
const firstMessage = 'Merhaba Bob! Mobil istemciden uçtan uca şifreli selam. 🔐';
await alice.page.getByTestId('message-input').fill(firstMessage);
await alice.page.getByTestId('send-button').click();
await alice.page.getByText(firstMessage, { exact: true }).waitFor({ timeout: 20_000 });
log('Alice mobil istemciden şifreli mesaj gönderdi');

// 5) Bob okunmamış rozetiyle mesajı alır
const aliceRow = bob.page.getByTestId('contact-row').filter({ hasText: 'Alice' });
await aliceRow.waitFor({ timeout: 10_000 });
await bob.page.getByTestId('unread-badge').waitFor({ timeout: 20_000 });
log('Bob mobil istemcide okunmamış rozetini gördü');
await aliceRow.click();
await bob.page.getByText(firstMessage, { exact: true }).waitFor({ timeout: 20_000 });
log('Bob mesajı çözdü');

// 6) Okundu tikleri
await alice.page.waitForFunction(
  () => document.querySelectorAll('[data-testid="message-status-read"]').length >= 1,
  null,
  { timeout: 20_000 },
);
await bob.page.screenshot({ path: `${SHOTS}/08-mobil-expo-sohbet.png` });
log('Alice tarafında okundu tiki oluştu');

// 7) Bob -> Alice
const reply = 'Merhaba Alice! Mobilde de her şey çalışıyor. ✨';
await bob.page.getByTestId('message-input').fill(reply);
await bob.page.getByTestId('send-button').click();
await bob.page.getByText(reply, { exact: true }).waitFor({ timeout: 20_000 });
await alice.page.getByText(reply, { exact: true }).waitFor({ timeout: 20_000 });
await alice.page.waitForFunction(
  () => document.querySelectorAll('[data-testid="message-status-read"]').length >= 1,
  null,
  { timeout: 20_000 },
);
await bob.page.waitForFunction(
  () => document.querySelectorAll('[data-testid="message-status-read"]').length >= 1,
  null,
  { timeout: 20_000 },
);
log('Karşılıklı yanıt ve okundu tikleri doğrulandı');

// 8) Bob sayfayı yeniler: oturum, kimlik ve geçmiş korunur
await bob.page.reload({ waitUntil: 'domcontentloaded' });
await bob.page.getByTestId('logout-button').waitFor({ state: 'visible', timeout: 40_000 });
await waitOnline(bob.page);
await bob.page.getByTestId('contact-row').filter({ hasText: 'Alice' }).click();
await bob.page.getByText(firstMessage, { exact: true }).waitFor({ timeout: 20_000 });
await bob.page.getByText(reply, { exact: true }).waitFor({ timeout: 20_000 });
log('Bob mobil istemci sayfasını yeniledi; geçmiş ve cihaz kimliği korundu');

// 9) Yenileme sonrası yeni mesaj
const secondMessage = 'İkinci mesaj: mobil istemci yenilemeden sonra da şifreli devam ediyor.';
await alice.page.getByTestId('message-input').fill(secondMessage);
await alice.page.getByTestId('send-button').click();
await bob.page.getByText(secondMessage, { exact: true }).waitFor({ timeout: 20_000 });
log('Yenileme sonrası yeni şifreli mesaj ulaştı');

await alice.page.screenshot({ path: `${SHOTS}/09-mobil-expo-alice.png` });
await bob.page.getByTestId('chat-back').click();
await bob.page.waitForTimeout(450);
await bob.page.screenshot({ path: `${SHOTS}/10-mobil-expo-liste.png` });
log('mobil ekran görüntüleri alındı');

// 9b) Mobil hesap silme: çıkış modalı → kalıcı silme modalı → parola → giriş ekranı
await bob.page.getByTestId('logout-button').click();
await bob.page.getByTestId('open-delete-account').waitFor({ timeout: 10_000 });
await bob.page.getByTestId('open-delete-account').click();
await bob.page.getByTestId('delete-password-input').waitFor({ timeout: 10_000 });
await bob.page.getByTestId('delete-password-input').fill(password);
await bob.page.getByTestId('confirm-delete-account').click();
await bob.page.getByTestId('tab-login').waitFor({ state: 'visible', timeout: 20_000 });
accountDeleted = true;
log('Mobil istemcide hesap silindi; giriş ekranına dönüldü');

const loginAfterDelete = await fetch(`${API_URL}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: `bob.mob.${runId}@sirdas.test`, password }),
});
assert.equal(loginAfterDelete.status, 401, 'silinen mobil hesapla giriş yapılamamalı');
log('Silinen mobil hesapla API girişi 401 döndü');

// 10) Ağ isteklerinde düz metin yok
assert.ok(messageRequests.length >= 3, 'mesaj istekleri kaydedilmeli');
for (const entry of messageRequests) {
  assert.ok(!entry.body.includes('Merhaba Bob'), `düz metin istekte: ${entry.label}`);
  assert.ok(!entry.body.includes('Merhaba Alice'), `düz metin istekte: ${entry.label}`);
  assert.ok(!entry.body.includes('İkinci mesaj'), `düz metin istekte: ${entry.label}`);
  const parsed = JSON.parse(entry.body);
  assert.equal(typeof parsed.ciphertext, 'string');
  assert.ok(parsed.ciphertext.length > 100);
}
log(`${messageRequests.length} mobil mesaj isteğinde düz metin yok`);

await writeFile(
  EVIDENCE,
  JSON.stringify(
    {
      platform: 'expo-web (mobil istemci kodu)',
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
log('MOBİL İSTEMCİ (EXPO WEB) TÜM TESTLERİ GEÇTİ');
await browser.close();
