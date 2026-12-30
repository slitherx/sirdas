import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { api, registerDummyDevice, registerUser, startTestServer } from './helpers.js';

const PUBLIC_KEY = Buffer.alloc(32, 7).toString('base64');
const DEVICE_2 = { 'X-Sirdas-Device': '2' };
const DEVICE_1 = { 'X-Sirdas-Device': '1' };
const DEVICE_3 = { 'X-Sirdas-Device': '3' };

function packet(label: string): string {
  return JSON.stringify({ label, ciphertext: 'x'.repeat(120) });
}

test('cihaz bağlama isteği yalnızca aynı kullanıcı ve bağlı bir cihaz tarafından onaylanır', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const alice = await registerUser(server.baseUrl, { email: 'link-alice@example.com', displayName: 'Alice' });
  const bob = await registerUser(server.baseUrl, { email: 'link-bob@example.com', displayName: 'Bob' });
  await registerDummyDevice(server.baseUrl, alice.token); // cihaz 1 (birincil, anahtarlı)
  await registerDummyDevice(server.baseUrl, bob.token);

  // Alice ikinci cihazını ekler; henüz anahtar yüklemez (bağlama öncesi).
  const aliceDevice2 = await api(server.baseUrl, '/api/devices/register', {
    method: 'POST',
    token: alice.token,
    body: { name: 'Alice yeni telefon', platform: 'ios' },
  });
  assert.equal(aliceDevice2.status, 201);
  assert.equal(aliceDevice2.body.device.deviceId, 2);

  const requestId = randomUUID();
  const created = await api(server.baseUrl, '/api/devices/link/requests', {
    method: 'POST',
    token: alice.token,
    headers: DEVICE_2,
    body: { id: requestId, publicKey: PUBLIC_KEY },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.request.requesterDeviceId, 2);
  assert.equal(created.body.request.publicKey, PUBLIC_KEY);
  assert.ok(created.body.request.expiresAt > Date.now());

  // Başka kullanıcı isteği göremez ve onaylayamaz.
  const bobRead = await api(server.baseUrl, `/api/devices/link/requests/${requestId}`, { token: bob.token });
  assert.equal(bobRead.status, 404);
  const bobApprove = await api(server.baseUrl, `/api/devices/link/requests/${requestId}/packet`, {
    method: 'POST',
    token: bob.token,
    body: { packet: packet('bob') },
  });
  assert.equal(bobApprove.status, 404);

  // Anahtarı olmayan (henüz bağlanmamış) bir cihaz onaylayamaz.
  const selfApprove = await api(server.baseUrl, `/api/devices/link/requests/${requestId}/packet`, {
    method: 'POST',
    token: alice.token,
    headers: DEVICE_2,
    body: { packet: packet('self') },
  });
  assert.equal(selfApprove.status, 409);
  assert.equal(selfApprove.body.error, 'DEVICE_NOT_LINKED');

  // Üçüncü bir bağlanmamış cihaz da onaylayamaz.
  const aliceDevice3 = await api(server.baseUrl, '/api/devices/register', {
    method: 'POST',
    token: alice.token,
    body: { name: 'Alice üçüncü', platform: 'android' },
  });
  assert.equal(aliceDevice3.body.device.deviceId, 3);
  const unlinkedApprove = await api(server.baseUrl, `/api/devices/link/requests/${requestId}/packet`, {
    method: 'POST',
    token: alice.token,
    headers: DEVICE_3,
    body: { packet: packet('unlinked') },
  });
  assert.equal(unlinkedApprove.status, 409);
  assert.equal(unlinkedApprove.body.error, 'DEVICE_NOT_LINKED');

  // Bağlı birinci cihaz şifreli paketi bırakır.
  const encrypted = packet('from-primary');
  const approved = await api(server.baseUrl, `/api/devices/link/requests/${requestId}/packet`, {
    method: 'POST',
    token: alice.token,
    headers: DEVICE_1,
    body: { packet: encrypted },
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));

  // İkinci onay reddedilir; paket değiştirilemez.
  const secondApprove = await api(server.baseUrl, `/api/devices/link/requests/${requestId}/packet`, {
    method: 'POST',
    token: alice.token,
    headers: DEVICE_1,
    body: { packet: packet('overwrite') },
  });
  assert.equal(secondApprove.status, 409);
  assert.equal(secondApprove.body.error, 'LINK_ALREADY_COMPLETED');

  // Yeni cihaz paketi okuyabilir; paket değişmemiştir.
  const fetched = await api(server.baseUrl, `/api/devices/link/requests/${requestId}`, {
    token: alice.token,
    headers: DEVICE_2,
  });
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.request.packet, encrypted);
  assert.equal(fetched.body.request.publicKey, PUBLIC_KEY);
  assert.equal(fetched.body.request.requesterDeviceId, 2);

  // Biçim doğrulaması.
  const badKey = await api(server.baseUrl, '/api/devices/link/requests', {
    method: 'POST',
    token: alice.token,
    headers: DEVICE_2,
    body: { id: randomUUID(), publicKey: 'kisa' },
  });
  assert.equal(badKey.status, 400);
  const badId = await api(server.baseUrl, '/api/devices/link/requests/gecersiz', {
    token: alice.token,
    headers: DEVICE_2,
  });
  assert.equal(badId.status, 400);

  // İstek sahibi cihaz kendi isteğini silebilir; silindikten sonra okunamaz.
  const deleted = await api(server.baseUrl, `/api/devices/link/requests/${requestId}`, {
    method: 'DELETE',
    token: alice.token,
    headers: DEVICE_2,
  });
  assert.equal(deleted.status, 200);
  const afterDelete = await api(server.baseUrl, `/api/devices/link/requests/${requestId}`, {
    token: alice.token,
    headers: DEVICE_2,
  });
  assert.equal(afterDelete.status, 404);
});

test('cihaz bağlama isteği süresi dolunca reddedilir; yeni istek öncekini değiştirir', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const alice = await registerUser(server.baseUrl, { email: 'link-expiry@example.com', displayName: 'Alice' });
  await registerDummyDevice(server.baseUrl, alice.token);
  const device2 = await api(server.baseUrl, '/api/devices/register', {
    method: 'POST',
    token: alice.token,
    body: { name: 'Yeni cihaz', platform: 'android' },
  });
  assert.equal(device2.body.device.deviceId, 2);

  const firstId = randomUUID();
  const first = await api(server.baseUrl, '/api/devices/link/requests', {
    method: 'POST',
    token: alice.token,
    headers: DEVICE_2,
    body: { id: firstId, publicKey: PUBLIC_KEY },
  });
  assert.equal(first.status, 201);

  // Süresi dolmuş istek okunamaz ve onaylanamaz.
  server.db
    .prepare('UPDATE device_link_requests SET expires_at = ? WHERE id = ?')
    .run(Date.now() - 1000, firstId);
  const expiredRead = await api(server.baseUrl, `/api/devices/link/requests/${firstId}`, {
    token: alice.token,
    headers: DEVICE_2,
  });
  assert.equal(expiredRead.status, 404);
  const secondId = randomUUID();
  const second = await api(server.baseUrl, '/api/devices/link/requests', {
    method: 'POST',
    token: alice.token,
    headers: DEVICE_2,
    body: { id: secondId, publicKey: PUBLIC_KEY },
  });
  assert.equal(second.status, 201);

  const expiredApprove = await api(server.baseUrl, `/api/devices/link/requests/${firstId}/packet`, {
    method: 'POST',
    token: alice.token,
    headers: DEVICE_1,
    body: { packet: packet('expired') },
  });
  assert.equal(expiredApprove.status, 404);

  // Yeni istek, aynı cihazın önceki isteğini değiştirir; eski istek artık yoktur.
  const oldAfterNew = await api(server.baseUrl, `/api/devices/link/requests/${firstId}`, {
    token: alice.token,
    headers: DEVICE_2,
  });
  assert.equal(oldAfterNew.status, 404);
  const newRead = await api(server.baseUrl, `/api/devices/link/requests/${secondId}`, {
    token: alice.token,
    headers: DEVICE_2,
  });
  assert.equal(newRead.status, 200);
  assert.equal(newRead.body.request.packet, null);
});
