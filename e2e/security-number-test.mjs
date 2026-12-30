import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createE2eeClient, createPreKeyUpload } from '@sirdas/e2ee';
import { inMemoryStore } from '@open-e2ee/signal-protocol-sdk/local/store/memory';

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
const EVIDENCE = 'docs/security-number-e2e-evidence.json';
await mkdir(SHOTS, { recursive: true });

const t0 = Date.now();
const log = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);
const password = 'sirdas-test-parola-2026';
const runId = Date.now().toString(36);
const aliceEmail = `alice.safety.${runId}@sirdas.test`;
const bobEmail = `bob.safety.${runId}@sirdas.test`;
const errors = [];

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
log('Chrome başlatıldı');

async function newPage(label) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'tr-TR' });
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

async function waitBobOnAlice(page) {
  await page.getByRole('button', { name: 'Kişileri yenile' }).click();
  await page.locator('.contact-name', { hasText: 'Bob' }).waitFor({ timeout: 10_000 });
}

async function openBobChat(page) {
  await page.locator('.contact-row', { hasText: 'Bob' }).click();
  await page.locator('.chat-peer strong', { hasText: 'Bob' }).waitFor({ timeout: 10_000 });
}

async function openSecurityModal(page) {
  await page.getByRole('button', { name: 'Güvenlik numarası' }).click();
  await page.locator('.security-card').waitFor({ timeout: 10_000 });
  await page.locator('.safety-number').waitFor({ timeout: 20_000 });
  const numeric = (await page.locator('.safety-number').getAttribute('data-safety-number')) ?? '';
  assert.match(numeric.replace(/\s+/g, ''), /^\d{60}$/, 'güvenlik numarası 60 haneli olmalı');
  const emojis = (await page.locator('.safety-emojis').innerText()).trim();
  assert.ok(emojis.length > 5, 'emoji temsili gösterilmeli');
  return { numeric, emojis };
}

const alice = await newPage('alice');
const bob = await newPage('bob');

// 1) İki kullanıcı ve ilk mesaj.
await register(alice.page, { name: 'Alice', email: aliceEmail });
await register(bob.page, { name: 'Bob', email: bobEmail });
await waitBobOnAlice(alice.page);
await bob.page.getByRole('button', { name: 'Kişileri yenile' }).click();
await bob.page.locator('.contact-name', { hasText: 'Alice' }).waitFor({ timeout: 10_000 });
await openBobChat(alice.page);
await bob.page.locator('.contact-row', { hasText: 'Alice' }).click();
await bob.page.locator('.chat-peer strong', { hasText: 'Alice' }).waitFor({ timeout: 10_000 });
const firstMessage = 'Güvenlik numarası denemesi için ilk mesaj.';
await alice.page.getByLabel('Mesaj').fill(firstMessage);
await alice.page.getByLabel('Mesaj').press('Enter');
await bob.page.locator('.bubble.in .bubble-text', { hasText: firstMessage }).waitFor({ timeout: 20_000 });
log('Alice ve Bob kaydoldu; ilk şifreli mesaj iletildi');

// 2) Alice güvenlik numarasını açar; Bob'un ekranıyla aynı olmalı.
const aliceNumbers = await openSecurityModal(alice.page);
await alice.page.screenshot({ path: `${SHOTS}/18-guvenlik-numarasi.png` });
assert.equal(await alice.page.locator('.security-status').innerText(), 'Henüz doğrulanmadı');
await alice.page.getByRole('button', { name: 'Numarayı doğruladım' }).click();
await alice.page.locator('.security-status', { hasText: 'Doğrulandı' }).waitFor({ timeout: 10_000 });
await alice.page.screenshot({ path: `${SHOTS}/19-guvenlik-numarasi-dogrulandi.png` });
await alice.page.getByRole('button', { name: 'Kapat', exact: true }).click();
await alice.page.locator('.security-button', { hasText: 'Doğrulandı' }).waitFor({ timeout: 10_000 });
log('Alice güvenlik numarasını doğruladı; sohbet başlığında Doğrulandı görünüyor');

const bobNumbers = await openSecurityModal(bob.page);
assert.equal(bobNumbers.numeric, aliceNumbers.numeric, 'iki tarafın güvenlik numarası aynı olmalı');
assert.equal(bobNumbers.emojis, aliceNumbers.emojis, 'emoji temsilleri de aynı olmalı');
assert.equal(await bob.page.locator('.security-status').innerText(), 'Henüz doğrulanmadı');
await bob.page.getByRole('button', { name: 'Kapat', exact: true }).click();
log('Bob aynı güvenlik numarasını gördü; iki taraf eşleşiyor');

// 3) Sayfa yenilemesinden sonra doğrulama korunur.
await alice.page.reload({ waitUntil: 'domcontentloaded' });
await alice.page.locator('.app-shell').waitFor({ state: 'visible', timeout: 45_000 });
await waitOnline(alice.page);
await waitBobOnAlice(alice.page);
await openBobChat(alice.page);
await alice.page.locator('.security-button', { hasText: 'Doğrulandı' }).waitFor({ timeout: 10_000 });
log('Sayfa yenilemesinden sonra doğrulama durumu korundu');

// 4) Bob'un cihaz kimliği sunucuda değiştirilir (ör. yerel veri kaybı ve yeni kimlik).
const bobTokens = JSON.parse(await bob.page.evaluate(() => localStorage.getItem('sirdas.tokens')));
const bobMe = await fetch(`${API_URL}/api/me`, {
  headers: { Authorization: `Bearer ${bobTokens.accessToken}` },
});
assert.equal(bobMe.status, 200);
const bobUserId = (await bobMe.json()).user.id;
const newStorage = inMemoryStore();
const newBobClient = await createE2eeClient({ userId: bobUserId, deviceId: 1, storage: newStorage });
const newUpload = await createPreKeyUpload(newStorage, { ecOneTimeCount: 5, kemOneTimeCount: 2 });
const replaced = await fetch(`${API_URL}/api/devices/me/keys`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bobTokens.accessToken}` },
  body: JSON.stringify(newUpload),
});
assert.equal(replaced.status, 200, 'Bob için yeni kimlik/prekey paketi yüklenebilmeli');
await newBobClient.stop();
await bob.context.close();
log('Bob’un cihaz kimliği yenilendi; eski Bob istemcisi kapatıldı');

// 5) Alice yeni bir mesaj gönderir: motor kimlik değişimini algılar ve uyarı bandı çıkar.
const afterChange = 'Kimlik değişikliğinden sonra gönderilen mesaj.';
await alice.page.getByLabel('Mesaj').fill(afterChange);
await alice.page.getByLabel('Mesaj').press('Enter');
await alice.page.locator('.bubble.out .bubble-text', { hasText: afterChange }).waitFor({ timeout: 20_000 });
await alice.page.locator('.security-banner').waitFor({ timeout: 20_000 });
await alice.page.locator('.security-button', { hasText: 'Numara değişti' }).waitFor({ timeout: 10_000 });
await alice.page.screenshot({ path: `${SHOTS}/20-guvenlik-numarasi-degisti.png` });
log('Kimlik değişimi otomatik algılandı; güvenlik uyarı bandı göründü');

// 6) Yeni numara eskisinden farklı; kullanıcı yeni numarayı doğrulayınca uyarı kalkar.
await alice.page.locator('.security-banner-action').click();
await alice.page.locator('.security-warning').waitFor({ timeout: 10_000 });
await alice.page.locator('.safety-number').waitFor({ timeout: 20_000 });
const changedNumeric = (await alice.page.locator('.safety-number').getAttribute('data-safety-number')) ?? '';
assert.match(changedNumeric.replace(/\s+/g, ''), /^\d{60}$/);
assert.notEqual(changedNumeric, aliceNumbers.numeric, 'kimlik değişince güvenlik numarası değişmeli');
assert.equal(await alice.page.locator('.security-status').innerText(), 'Henüz doğrulanmadı');
await alice.page.screenshot({ path: `${SHOTS}/21-guvenlik-numarasi-yeni.png` });

await alice.page.getByRole('button', { name: 'Numarayı doğruladım' }).click();
await alice.page.locator('.security-status', { hasText: 'Doğrulandı' }).waitFor({ timeout: 10_000 });
await alice.page.getByRole('button', { name: 'Kapat', exact: true }).click();
await alice.page.locator('.security-banner').waitFor({ state: 'detached', timeout: 10_000 });
await alice.page.locator('.security-button', { hasText: 'Doğrulandı' }).waitFor({ timeout: 10_000 });
log('Yeni güvenlik numarası doğrulandı; uyarı bandı kalktı');

await writeFile(
  EVIDENCE,
  JSON.stringify(
    {
      timestamp: new Date().toISOString(),
      platform: 'web (gerçek Chrome, iki kullanıcı)',
      appUrl: APP_URL,
      safetyNumberDigits: aliceNumbers.numeric.replace(/\s+/g, '').length,
      safetyNumbersMatch: true,
      emojisMatch: true,
      aliceVerified: true,
      verificationPersistedAfterReload: true,
      bobVerified: false,
      identityChangeSimulatedBy: 'PUT /api/devices/me/keys ile yeni hesap kimliği',
      identityChangeAutoDetectedOnSend: true,
      identityChangeBannerShown: true,
      safetyNumberChanged: true,
      reVerifiedAfterChange: true,
      bannerClearedAfterVerification: true,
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
log('GÜVENLİK NUMARASI E2E TESTİ GEÇTİ');
await browser.close();
