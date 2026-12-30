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
const SHOTS = 'docs/screenshots';
const EVIDENCE = 'docs/multi-device-e2e-evidence.json';
await mkdir(SHOTS, { recursive: true });

const t0 = Date.now();
const log = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);
const password = 'sirdas-test-parola-2026';
const runId = Date.now().toString(36);
const aliceEmail = `alice.multi.${runId}@sirdas.test`;
const bobEmail = `bob.multi.${runId}@sirdas.test`;
const errors = [];
const messageRequests = [];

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

async function submitLogin(page, { email }) {
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.auth-card');
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Şifre').fill(password);
  await page.getByRole('button', { name: 'Giriş yap' }).click();
}

/** Yeni tarayıcıda giriş yapar; cihaz bağlama ekranındaki kodu mevcut cihazda onaylatır. */
async function loginAndLink(page, existingDevicePage, { email }) {
  await submitLogin(page, { email });
  await page.getByRole('heading', { name: 'Bu cihazı hesabınıza bağlayın' }).waitFor({ timeout: 30_000 });
  await page.getByLabel('Bağlantı kodu').waitFor({ timeout: 15_000 });
  const code = await page.getByLabel('Bağlantı kodu').inputValue();
  assert.ok(code.startsWith('SIRDAS-LINK:v1:'), 'yeni cihaz bağlantı kodu üretmeli');

  await existingDevicePage.getByRole('button', { name: 'Cihazlar' }).click();
  await existingDevicePage.locator('.devices-card').waitFor({ timeout: 10_000 });
  await existingDevicePage.getByRole('button', { name: '+ Yeni cihaz bağla' }).click();
  await existingDevicePage.getByLabel('Bağlantı kodu').fill(code);
  await existingDevicePage.getByRole('button', { name: 'Cihazı bağla' }).click();
  await existingDevicePage.getByText('Yeni cihaz bağlandı.').waitFor({ timeout: 20_000 });
  await existingDevicePage.waitForFunction(() => document.querySelectorAll('.device-row').length === 2, null, {
    timeout: 15_000,
  });
  await existingDevicePage.getByRole('button', { name: 'Kapat' }).click();

  await page.locator('.app-shell').waitFor({ state: 'visible', timeout: 45_000 });
  await waitOnline(page);
}

async function refreshContacts(page) {
  await page.getByRole('button', { name: 'Kişileri yenile' }).click();
  await page.locator('.contact-name', { hasText: 'Bob' }).waitFor({ timeout: 10_000 });
}

async function openBobChat(page) {
  await page.locator('.contact-row', { hasText: 'Bob' }).click();
  await page.locator('.chat-peer strong', { hasText: 'Bob' }).waitFor({ timeout: 10_000 });
}

async function send(page, text) {
  await page.getByLabel('Mesaj').fill(text);
  await page.getByLabel('Mesaj').press('Enter');
}

async function waitBubble(page, selector, text) {
  await page.locator(`${selector} .bubble-text`, { hasText: text }).waitFor({ timeout: 20_000 });
}

const alice1 = await newPage('alice1');
const alice2 = await newPage('alice2');
const bob = await newPage('bob');

// 1) Alice birinci cihaz, Bob kendi cihazı.
await register(alice1.page, { name: 'Alice', email: aliceEmail });
await register(bob.page, { name: 'Bob', email: bobEmail });
log('Alice (1. cihaz) ve Bob kaydoldu');

// 2) Alice aynı hesapla ikinci tarayıcıda giriş yapar; cihaz bağlama kodu
//    birinci cihazda onaylanır ve hesap kimliği şifreli olarak aktarılır.
await loginAndLink(alice2.page, alice1.page, { email: aliceEmail });
await alice2.page.locator('.self-text strong', { hasText: 'Alice' }).waitFor({ timeout: 15_000 });
const deviceId1 = Number(await alice1.page.evaluate(() => localStorage.getItem('sirdas.device')));
const deviceId2 = Number(await alice2.page.evaluate(() => localStorage.getItem('sirdas.device')));
assert.ok(deviceId1 >= 1 && deviceId2 >= 1, 'her iki cihazın numarası bilinmeli');
assert.notEqual(deviceId1, deviceId2, 'ikinci giriş yeni cihaz numarası almalı');
log(`Alice iki cihazda çevrimiçi (cihaz ${deviceId1} ve ${deviceId2})`);

const alice1Tokens = JSON.parse(await alice1.page.evaluate(() => localStorage.getItem('sirdas.tokens')));
const alice2Tokens = JSON.parse(await alice2.page.evaluate(() => localStorage.getItem('sirdas.tokens')));
assert.ok(alice1Tokens?.accessToken && alice2Tokens?.accessToken);
const devicesResponse = await fetch(`${API_URL}/api/devices`, {
  headers: { Authorization: `Bearer ${alice1Tokens.accessToken}` },
});
assert.equal(devicesResponse.status, 200);
const devicesBody = await devicesResponse.json();
assert.equal(devicesBody.devices.length, 2, 'hesapta iki cihaz görünmeli');
assert.equal(devicesBody.currentDeviceId, deviceId1);

// 3) Üç istemci de kişi listesini yeniler ve Bob sohbetini açar.
await refreshContacts(alice1.page);
await refreshContacts(alice2.page);
await bob.page.getByRole('button', { name: 'Kişileri yenile' }).click();
await bob.page.locator('.contact-name', { hasText: 'Alice' }).waitFor({ timeout: 10_000 });
await openBobChat(alice1.page);
await openBobChat(alice2.page);
await bob.page.locator('.contact-row', { hasText: 'Alice' }).click();
await bob.page.locator('.chat-peer strong', { hasText: 'Alice' }).waitFor({ timeout: 10_000 });
log('üç istemci de karşı tarafın sohbetini açtı');

// 4) Alice 2. cihazdan gönderir: Bob alır, Alice 1. cihazda gönderilen kopyayı görür.
const fromDevice2 = 'İkinci cihazdan gönderilen şifreli mesaj.';
await send(alice2.page, fromDevice2);
await waitBubble(bob.page, '.bubble.in', fromDevice2);
await waitBubble(alice1.page, '.bubble.out', fromDevice2);
await waitBubble(alice2.page, '.bubble.out', fromDevice2);
log('2. cihazdan gönderilen mesaj Bob’a ulaştı; 1. cihazda gönderilen kopya oluştu');

// 5) Bob yanıtlar: Alice'in iki cihazı da alır.
const bobReply = 'Bob’dan iki cihaza da giden yanıt.';
await send(bob.page, bobReply);
await waitBubble(alice1.page, '.bubble.in', bobReply);
await waitBubble(alice2.page, '.bubble.in', bobReply);
log('Bob’un yanıtı Alice’in iki cihazına da ulaştı');

// 6) Alice 1. cihazdan gönderir: Bob alır, Alice 2. cihazda gönderilen kopya oluşur.
const fromDevice1 = 'Birinci cihazdan gönderilen şifreli mesaj.';
await send(alice1.page, fromDevice1);
await waitBubble(bob.page, '.bubble.in', fromDevice1);
await waitBubble(alice2.page, '.bubble.out', fromDevice1);
log('1. cihazdan gönderilen mesaj Bob’a ulaştı; 2. cihazda gönderilen kopya oluştu');

// 7) Bob'un ikinci yanıtı iki cihaza da gider.
const bobSecond = 'Bob’un ikinci yanıtı.';
await send(bob.page, bobSecond);
await waitBubble(alice1.page, '.bubble.in', bobSecond);
await waitBubble(alice2.page, '.bubble.in', bobSecond);
log('Bob’un ikinci yanıtı iki cihaza da ulaştı');

// 8) Cihaz yönetimi: Alice 1. cihazdan diğer cihazı kaldırır.
await alice1.page.getByRole('button', { name: 'Cihazlar' }).click();
await alice1.page.locator('.devices-card').waitFor({ timeout: 10_000 });
await alice1.page.waitForFunction(() => document.querySelectorAll('.device-row').length === 2, null, {
  timeout: 10_000,
});
await alice1.page.screenshot({ path: `${SHOTS}/15-cihazlar.png` });
const otherRow = alice1.page.locator('.device-row').filter({ hasNotText: 'Bu cihaz' });
assert.equal(await otherRow.count(), 1, 'kendi cihazı dışında bir cihaz olmalı');
await otherRow.getByRole('button', { name: 'Kaldır' }).click();
await otherRow.locator('.danger-button').click();
await alice1.page.waitForFunction(() => document.querySelectorAll('.device-row').length === 1, null, {
  timeout: 15_000,
});
await alice1.page.screenshot({ path: `${SHOTS}/16-cihazlar-tek.png` });
await alice1.page.getByRole('button', { name: 'Kapat' }).click();
log('Alice 2. cihazı arayüzden kaldırdı; listede yalnızca kendi cihazı kaldı');

// 9) Kaldırılan cihaz oturumu sonlanır: arayüz uyarısı, refresh 401, pending 409.
await alice2.page.getByText('Bu cihaz hesabınızdan kaldırıldı.').waitFor({ timeout: 20_000 });
await alice2.page.screenshot({ path: `${SHOTS}/17-cihaz-kaldirildi.png` });
const refreshAfterRemoval = await fetch(`${API_URL}/api/auth/refresh`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Sirdas-Device': String(deviceId2) },
  body: JSON.stringify({ refreshToken: alice2Tokens.refreshToken }),
});
assert.equal(refreshAfterRemoval.status, 401, 'kaldırılan cihazın refresh token’ı reddedilmeli');
const pendingAfterRemoval = await fetch(`${API_URL}/api/messages/pending`, {
  headers: { Authorization: `Bearer ${alice2Tokens.accessToken}` },
});
assert.equal(pendingAfterRemoval.status, 409, 'kaldırılan cihazın uç nokta erişimi reddedilmeli');
assert.equal((await pendingAfterRemoval.json()).error, 'DEVICE_REPLACED');
log('Kaldırılan cihaz oturumu sonlandı; refresh 401, uç nokta erişimi 409 DEVICE_REPLACED');

// 10) Alice 1. cihaz etkilenmez; yeni mesaj Bob'a ulaşır.
const afterRemoval = 'Cihaz kaldırıldıktan sonra 1. cihazdan mesaj.';
await send(alice1.page, afterRemoval);
await waitBubble(bob.page, '.bubble.in', afterRemoval);
const meAfter = await fetch(`${API_URL}/api/me`, {
  headers: { Authorization: `Bearer ${alice1Tokens.accessToken}` },
});
assert.equal(meAfter.status, 200);
await waitOnline(alice1.page);
log('1. cihaz çalışmaya devam etti; yeni mesaj Bob’a ulaştı');

// 11) Ağ isteklerinde düz metin yok.
assert.ok(messageRequests.length >= 8, 'çoklu cihaz trafiği kaydedilmeli');
for (const entry of messageRequests) {
  for (const text of [fromDevice2, fromDevice1, bobReply, bobSecond, afterRemoval]) {
    assert.ok(!entry.body.includes(text), `düz metin istekte: ${entry.label} / ${text}`);
  }
  const parsed = JSON.parse(entry.body);
  assert.equal(typeof parsed.ciphertext, 'string');
  assert.ok(parsed.ciphertext.length > 100);
}
log(`${messageRequests.length} mesaj isteğinde düz metin yok; yalnızca şifreli metin var`);

await writeFile(
  EVIDENCE,
  JSON.stringify(
    {
      timestamp: new Date().toISOString(),
      platform: 'web (gerçek Chrome, iki Alice cihazı + bir Bob cihazı)',
      appUrl: APP_URL,
      aliceEmail,
      bobEmail,
      devicesBefore: devicesBody.devices.map((device) => ({
        deviceId: device.deviceId,
        name: device.name,
        platform: device.platform,
      })),
      currentDeviceId: devicesBody.currentDeviceId,
      secondDeviceLogin: true,
      sentCopySyncedToOtherDevice: true,
      receivedOnBothDevices: true,
      deviceRemovedFromUi: true,
      removedDeviceFatalNotice: true,
      removedDeviceRefreshStatus: refreshAfterRemoval.status,
      removedDevicePendingStatus: pendingAfterRemoval.status,
      removedDeviceError: 'DEVICE_REPLACED',
      remainingDeviceStillWorks: true,
      messageRequests: messageRequests.length,
      plaintextInRequests: false,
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
log('ÇOKLU CİHAZ E2E TESTİ GEÇTİ');
await browser.close();
