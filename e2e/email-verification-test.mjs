import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

// API'nin REQUIRE_EMAIL_VERIFICATION=true, EMAIL_DEV_OUTBOX=true ve
// APP_PUBLIC_URL=http://127.0.0.1:4173 ile çalışması gerekir.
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
const EVIDENCE = 'docs/email-verification-e2e-evidence.json';
await mkdir(SHOTS, { recursive: true });

const t0 = Date.now();
const log = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);
const password = 'sirdas-test-parola-2026';
const runId = Date.now().toString(36);
const email = `verify.${runId}@sirdas.test`;
const errors = [];

async function fetchEmails() {
  const response = await fetch(`${API_URL}/api/dev/emails`);
  assert.equal(response.status, 200, 'geliştirme e-posta kutusu açık olmalı (EMAIL_DEV_OUTBOX=true)');
  const data = await response.json();
  return (data.messages ?? []).filter(
    (message) => message.to === email && /doğrulama/i.test(message.subject),
  );
}

async function waitForEmails(count) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const messages = await fetchEmails();
    if (messages.length >= count) return messages;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Beklenen ${count} doğrulama e-postası gelmedi.`);
}

function extractVerifyToken(message) {
  const match = /\?verify=([A-Za-z0-9_-]+)/.exec(message.text);
  assert.ok(match?.[1], 'e-postada doğrulama bağlantısı bulunmalı');
  return match[1];
}

async function loginApi() {
  return fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
}

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
log('Chrome başlatıldı');

const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'tr-TR' });
const page = await context.newPage();
page.on('pageerror', (error) => {
  errors.push(`pageerror: ${error.message}`);
  log('PAGEERROR', error.message);
});
page.on('console', (message) => {
  if (message.type() === 'error') {
    const text = message.text();
    errors.push(`console: ${text}`);
    log('CONSOLE ERROR', text.slice(0, 300));
  }
});

// 1) Kayıt: e-posta doğrulaması zorunlu → oturum açılmaz, doğrulama paneli görünür.
await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.auth-card');
await page.getByRole('tab', { name: 'Hesap oluştur' }).click();
await page.getByLabel('Görünen ad').fill('Deniz');
await page.getByLabel('E-posta').fill(email);
await page.getByLabel('Şifre').fill(password);
await page.getByRole('button', { name: 'Hesabı oluştur' }).click();
await page.getByRole('heading', { name: 'E-postanızı doğrulayın' }).waitFor({ timeout: 20_000 });
assert.equal(await page.locator('.app-shell').count(), 0, 'doğrulanmadan uygulama açılmamalı');
const storedBefore = await page.evaluate(() => localStorage.getItem('sirdas.tokens'));
assert.equal(storedBefore, null, 'doğrulanmadan oturum anahtarı saklanmamalı');
await page.screenshot({ path: `${SHOTS}/13-eposta-dogrulama-bekliyor.png` });
log('Kayıt sonrası doğrulama paneli görüntülendi; oturum açılmadı');

// 2) Doğrulanmamış hesapla giriş API'de reddedilir.
const blockedLogin = await loginApi();
assert.equal(blockedLogin.status, 403, 'doğrulanmamış hesapla giriş 403 dönmeli');
assert.equal((await blockedLogin.json()).error, 'EMAIL_NOT_VERIFIED');
log('Doğrulanmamış hesapla API girişi 403 EMAIL_NOT_VERIFIED döndü');

// 3) İlk doğrulama e-postası ve bağlantısı.
const firstMessages = await waitForEmails(1);
const firstToken = extractVerifyToken(firstMessages[0]);
assert.ok(firstToken.length >= 32);

// 4) Arayüzden yeniden gönderim: yeni e-posta gelir, eski bağlantı geçersizleşir.
await page.getByRole('button', { name: 'Doğrulama e-postasını tekrar gönder' }).click();
await page.getByText('Doğrulama bağlantısı gönderildi.').waitFor({ timeout: 10_000 });
const messages = await waitForEmails(2);
const latestToken = extractVerifyToken(messages.at(-1));
assert.notEqual(latestToken, firstToken, 'yeniden gönderim yeni token üretmeli');

const oldTokenResponse = await fetch(`${API_URL}/api/auth/verify-email`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ token: firstToken }),
});
assert.equal(oldTokenResponse.status, 400, 'eski doğrulama bağlantısı geçersiz olmalı');
assert.equal((await oldTokenResponse.json()).error, 'INVALID_VERIFICATION_TOKEN');
log('Yeniden gönderim yeni bağlantı üretti; eski bağlantı reddedildi');

// 5) Doğrulama bağlantısını tarayıcıda aç: oturum açılır ve uygulama görünür.
const verifyUrl = new URL(APP_URL);
verifyUrl.searchParams.set('verify', latestToken);
await page.goto(verifyUrl.toString(), { waitUntil: 'domcontentloaded' });
await page.locator('.app-shell').waitFor({ state: 'visible', timeout: 45_000 });
await page.locator('.self-text strong', { hasText: 'Deniz' }).waitFor({ timeout: 15_000 });
await page.waitForFunction(() => !document.querySelector('.connection-strip'), null, {
  timeout: 20_000,
});
assert.ok(!page.url().includes('verify='), 'doğrulama parametresi URL’den temizlenmeli');
const storedAfter = await page.evaluate(() => localStorage.getItem('sirdas.tokens'));
assert.ok(storedAfter && JSON.parse(storedAfter).accessToken, 'doğrulama sonrası oturum saklanmalı');
await page.screenshot({ path: `${SHOTS}/14-eposta-dogrulandi.png` });
log('Doğrulama bağlantısı açıldı; oturum açıldı ve uygulama çevrimiçi');

// 6) Doğrulama sonrası API girişi ve /api/me başarılıdır.
const verifiedLogin = await loginApi();
assert.equal(verifiedLogin.status, 200, 'doğrulanmış hesapla giriş 200 dönmeli');
const loginBody = await verifiedLogin.json();
assert.equal(loginBody.user.emailVerified, true);
const meResponse = await fetch(`${API_URL}/api/me`, {
  headers: { Authorization: `Bearer ${loginBody.tokens.accessToken}` },
});
assert.equal(meResponse.status, 200);
assert.equal((await meResponse.json()).user.emailVerified, true);
log('Doğrulanmış hesapla giriş ve /api/me başarılı; emailVerified=true');

await writeFile(
  EVIDENCE,
  JSON.stringify(
    {
      timestamp: new Date().toISOString(),
      platform: 'web (gerçek Chrome)',
      appUrl: APP_URL,
      email,
      verificationRequired: true,
      verificationPanelShown: true,
      sessionBeforeVerification: false,
      loginBeforeVerification: { status: 403, error: 'EMAIL_NOT_VERIFIED' },
      verificationEmails: messages.length,
      resendSupersededPreviousLink: true,
      verifiedInBrowser: true,
      verificationParamCleared: true,
      loginAfterVerification: { status: 200, emailVerified: true },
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
log('E-POSTA DOĞRULAMA E2E TESTİ GEÇTİ');
await browser.close();
