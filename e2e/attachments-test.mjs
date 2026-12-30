import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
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
const EVIDENCE = 'docs/attachments-e2e-evidence.json';
await mkdir(SHOTS, { recursive: true });
await mkdir('data', { recursive: true });

const t0 = Date.now();
const log = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);
const password = 'sirdas-test-parola-2026';
const runId = Date.now().toString(36);
const aliceEmail = `alice.media.${runId}@sirdas.test`;
const bobEmail = `bob.media.${runId}@sirdas.test`;
const errors = [];
const uploadRequests = [];
const messageRequests = [];

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

/** Basit, geçerli bir 160x100 RGBA PNG üretir (harici görsel kütüphanesi olmadan). */
function makePng(width = 160, height = 100) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = rowStart + 1 + x * 4;
      raw[offset] = 20 + Math.round((x / width) * 90);
      raw[offset + 1] = 110 + Math.round((y / height) * 90);
      raw[offset + 2] = 170;
      raw[offset + 3] = 255;
    }
  }
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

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
  page.on('request', (request) => {
    if (request.method() !== 'POST') return;
    if (request.url().endsWith('/api/attachments')) {
      uploadRequests.push({ label, body: request.postDataBuffer() ?? Buffer.alloc(0) });
    }
    if (request.url().endsWith('/api/messages')) {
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

async function sendAttachment(page, file, caption) {
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.locator('.pending-attachment-name', { hasText: file.name }).waitFor({ timeout: 10_000 });
  if (caption) await page.getByLabel('Mesaj').fill(caption);
  await page.getByLabel('Mesaj').press('Enter');
}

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
log('Alice ve Bob kaydoldu; sohbetler açıldı');

// 1) Şifreli görsel + açıklama.
const png = makePng();
const imageName = 'sirdas-gorsel.png';
const imageCaption = 'Şifreli görsel eki — yalnızca cihazlarda çözülür.';
await sendAttachment(alice.page, { name: imageName, mimeType: 'image/png', buffer: png }, imageCaption);
await alice.page.locator('.bubble.out .bubble-text', { hasText: imageCaption }).waitFor({ timeout: 30_000 });
await alice.page.screenshot({ path: `${SHOTS}/22-medya-eki-gonderim.png` });
await bob.page.locator('.bubble.in .bubble-text', { hasText: imageCaption }).waitFor({ timeout: 30_000 });
await bob.page.locator('.bubble.in img.attachment-image').waitFor({ timeout: 30_000 });
await bob.page.waitForFunction(
  () => {
    const image = document.querySelector('.bubble.in img.attachment-image');
    return image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0;
  },
  null,
  { timeout: 20_000 },
);
const imageWidth = await bob.page.evaluate(() => {
  const image = document.querySelector('.bubble.in img.attachment-image');
  return image instanceof HTMLImageElement ? image.naturalWidth : 0;
});
assert.ok(imageWidth > 0, 'alıcıda görsel önizlemesi yüklenmeli');
await bob.page.screenshot({ path: `${SHOTS}/23-medya-eki-alindi.png` });

const [imageDownload] = await Promise.all([
  bob.page.waitForEvent('download'),
  bob.page.locator('.bubble.in .attachment-download').first().click(),
]);
assert.equal(imageDownload.suggestedFilename(), imageName);
const downloadedImagePath = 'data/e2e-indirilen-gorsel.png';
await imageDownload.saveAs(downloadedImagePath);
const downloadedImage = await readFile(downloadedImagePath);
assert.deepEqual(downloadedImage, png, 'indirilen görsel orijinaliyle birebir aynı olmalı');
log('Görsel Bob’a ulaştı, önizlendi ve indirilen baytlar birebir doğrulandı');

// 2) Şifreli metin dosyası + açıklama.
const marker = 'SIRDAŞ GİZLİ DOSYA İÇERİĞİ — bu metin ağda düz görünmemeli. 9f2c7a1b';
const fileBytes = Buffer.from(`${marker}\nİkinci satır: uçtan uca şifreli ek.\n`, 'utf8');
const fileName = 'notlar.txt';
const fileCaption = 'Notlar dosyası ektedir.';
await sendAttachment(alice.page, { name: fileName, mimeType: 'text/plain', buffer: fileBytes }, fileCaption);
await alice.page.locator('.bubble.out .bubble-text', { hasText: fileCaption }).waitFor({ timeout: 30_000 });
await bob.page.locator('.bubble.in .bubble-text', { hasText: fileCaption }).waitFor({ timeout: 30_000 });
await bob.page.locator('.bubble.in .attachment-file-name', { hasText: fileName }).waitFor({ timeout: 30_000 });
await bob.page.screenshot({ path: `${SHOTS}/24-medya-dosya-alindi.png` });

const [fileDownload] = await Promise.all([
  bob.page.waitForEvent('download'),
  bob.page.getByRole('button', { name: `${fileName} dosyasını indir` }).click(),
]);
assert.equal(fileDownload.suggestedFilename(), fileName);
const downloadedFile = 'data/e2e-indirilen-notlar.txt';
await fileDownload.saveAs(downloadedFile);
assert.equal(await readFile(downloadedFile, 'utf8'), fileBytes.toString('utf8'));
log('Metin dosyası Bob’a ulaştı, indirildi ve içerik birebir doğrulandı');

// 3) Ağda düz metin ve şifrelenmemiş dosya yok; yüklenen blob AES-GCM etiketiyle büyümüş.
assert.equal(uploadRequests.length, 2, 'iki ek yüklemesi yapılmalı');
const [imageUpload, fileUpload] = uploadRequests;
assert.equal(imageUpload.body.length, png.length + 16, 'görsel AES-GCM etiketiyle şifrelenmeli');
assert.equal(fileUpload.body.length, fileBytes.length + 16, 'dosya AES-GCM etiketiyle şifrelenmeli');
assert.ok(!imageUpload.body.equals(png), 'yüklenen görsel düz metin olmamalı');
assert.ok(!fileUpload.body.equals(fileBytes), 'yüklenen dosya düz metin olmamalı');
assert.ok(!fileUpload.body.includes(Buffer.from(marker, 'utf8')), 'dosya içeriği yüklemede düz olmamalı');
assert.ok(!fileUpload.body.includes(Buffer.from(fileName, 'utf8')), 'dosya adı blob içinde olmamalı');
assert.ok(messageRequests.length >= 2, 'mesaj zarfları kaydedilmeli');
for (const entry of messageRequests) {
  assert.ok(!entry.body.includes(marker), `dosya içeriği mesaj isteğinde düz: ${entry.label}`);
  assert.ok(!entry.body.includes(fileName), `dosya adı mesaj isteğinde düz: ${entry.label}`);
  assert.ok(!entry.body.includes(imageCaption), `görsel açıklaması mesaj isteğinde düz: ${entry.label}`);
  const parsed = JSON.parse(entry.body);
  assert.equal(typeof parsed.ciphertext, 'string');
  assert.ok(parsed.ciphertext.length > 100);
  assert.equal(typeof parsed.attachmentId, 'string');
}
log("2 ek yüklemesi ve mesaj zarflarında düz metin/dosya adı yok; blob'lar AES-GCM ile şişmiş");

await writeFile(
  EVIDENCE,
  JSON.stringify(
    {
      timestamp: new Date().toISOString(),
      platform: 'web (gerçek Chrome, iki kullanıcı)',
      appUrl: APP_URL,
      image: {
        name: imageName,
        plaintextBytes: png.length,
        uploadedCiphertextBytes: imageUpload.body.length,
        naturalWidthAtRecipient: imageWidth,
        downloadedMatchesOriginal: true,
        captionDelivered: true,
      },
      file: {
        name: fileName,
        plaintextBytes: fileBytes.length,
        uploadedCiphertextBytes: fileUpload.body.length,
        downloadedContentMatches: true,
        plaintextInUploadRequest: false,
        fileNameInUploadRequest: false,
        plaintextInMessageRequests: false,
      },
      uploadRequests: uploadRequests.length,
      messageRequests: messageRequests.length,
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
log('ŞİFRELİ EK E2E TESTİ GEÇTİ');
await browser.close();
