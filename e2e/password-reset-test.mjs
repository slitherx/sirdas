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
if (!CHROME) throw new Error('Chrome bulunamadı. CHROME_PATH ayarlayın.');
await mkdir('docs/screenshots', { recursive: true });

const t0 = Date.now();
const log = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);
const errors = [];
const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'tr-TR' });
const page = await context.newPage();
page.on('pageerror', (error) => {
  errors.push(`pageerror: ${error.message}`);
  log('PAGEERROR', error.message);
});
page.on('console', (message) => {
  if (message.type() === 'error') {
    errors.push(`console: ${message.text()}`);
    log('CONSOLE ERROR', message.text().slice(0, 300));
  }
});

const runId = Date.now().toString(36);
const email = `reset.${runId}@sirdas.test`;
const oldPassword = 'eski-parola-2026!';
const newPassword = 'yeni-parola-2026!';

// Kullanıcıyı API üzerinden oluştur; tarayıcıda oturum yok.
const register = await fetch(`${API_URL}/api/auth/register`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: oldPassword, displayName: 'Reset Test' }),
});
assert.equal(register.status, 201);
const registered = await register.json();
// Sıfırlama öncesi ikinci bir oturum aç (iptal edilmeli).
const loginBefore = await fetch(`${API_URL}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: oldPassword }),
});
assert.equal(loginBefore.status, 200);
const oldRefreshToken = (await loginBefore.json()).tokens.refreshToken;

await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
await page.locator('.auth-card').waitFor({ timeout: 30_000 });
await page.getByRole('button', { name: 'Şifremi unuttum' }).click();
await page.getByRole('heading', { name: 'Şifrenizi sıfırlayın' }).waitFor({ timeout: 10_000 });
await page.screenshot({ path: 'docs/screenshots/11-sifre-sifirlama-talebi.png' });
await page.getByLabel('E-posta').fill(email);
await page.getByRole('button', { name: 'Sıfırlama bağlantısı gönder' }).click();
await page.locator('.auth-success').waitFor({ timeout: 15_000 });
log('Şifre sıfırlama talebi gönderildi; genel başarı mesajı gösterildi');

const outboxResponse = await fetch(`${API_URL}/api/dev/emails`);
assert.equal(outboxResponse.status, 200, 'geliştirme e-posta kutusu açık olmalı (EMAIL_DEV_OUTBOX=true)');
const outbox = await outboxResponse.json();
const message = outbox.messages.find((item) => item.to === email && /sıfırlama/i.test(item.subject));
assert.ok(message, 'alıcıya sıfırlama e-postası gönderilmeli');
const linkMatch = /\?reset=([A-Za-z0-9_-]+)/.exec(message.text);
assert.ok(linkMatch?.[1], 'e-postada sıfırlama bağlantısı olmalı');
const resetToken = linkMatch[1];
log('Geliştirme e-posta kutusundan sıfırlama bağlantısı alındı');

await page.goto(`${APP_URL}?reset=${encodeURIComponent(resetToken)}`, { waitUntil: 'domcontentloaded' });
await page.locator('.reset-card').waitFor({ timeout: 20_000 });
await page.screenshot({ path: 'docs/screenshots/12-yeni-sifre.png' });
await page.locator('input[name="newPassword"]').fill(newPassword);
await page.locator('input[name="confirmPassword"]').fill(newPassword);
await page.getByRole('button', { name: 'Şifreyi güncelle' }).click();
await page.locator('.auth-card').waitFor({ timeout: 20_000 });
await page.locator('.auth-success').waitFor({ timeout: 10_000 });
assert.ok(!page.url().includes('reset='), 'sıfırlama parametresi URL\'den temizlenmeli');
log('Yeni şifre belirlendi; giriş ekranına dönüldü');

// Eski parola çalışmaz, yeni parola çalışır.
const oldLogin = await fetch(`${API_URL}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: oldPassword }),
});
assert.equal(oldLogin.status, 401);
const newLoginResponse = await fetch(`${API_URL}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: newPassword }),
});
assert.equal(newLoginResponse.status, 200);
const newLogin = await newLoginResponse.json();
assert.equal(newLogin.user.id, registered.user.id);

// Sıfırlama öncesi refresh oturumu iptal edilmiş olmalı.
const oldRefresh = await fetch(`${API_URL}/api/auth/refresh`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ refreshToken: oldRefreshToken }),
});
assert.equal(oldRefresh.status, 401);
log('Eski parola ve eski refresh oturumu reddedildi; yeni parola ile giriş başarılı');

await writeFile(
  'docs/password-reset-e2e-evidence.json',
  JSON.stringify(
    {
      emailSent: true,
      resetLinkOpened: true,
      oldPasswordLoginStatus: oldLogin.status,
      oldRefreshTokenStatus: oldRefresh.status,
      newPasswordLoginStatus: newLoginResponse.status,
      consoleErrors: errors,
    },
    null,
    2,
  ),
);

assert.equal(errors.length, 0, 'tarayıcı konsolunda hata olmamalı');
log('ŞİFRE SIFIRLAMA E2E TESTİ GEÇTİ');
await browser.close();
