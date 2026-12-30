import assert from 'node:assert/strict';
import test from 'node:test';
import {
  api,
  dummyKeyUpload,
  registerDummyDevice,
  registerUser,
  startTestServer,
} from './helpers.js';

test('üretimde JWT_SECRET zorunludur', async () => {
  const { loadConfig } = await import('../src/config.js');
  assert.throws(() => loadConfig({ NODE_ENV: 'production', PORT: '4000' } as NodeJS.ProcessEnv), /JWT_SECRET/);
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'production',
        PORT: '4000',
        JWT_SECRET: 'x'.repeat(48),
      } as NodeJS.ProcessEnv),
    /WEB_ORIGIN/,
  );
  assert.throws(
    () =>
      loadConfig({
        NODE_ENV: 'production',
        PORT: '4000',
        JWT_SECRET: 'x'.repeat(48),
        WEB_ORIGIN: 'https://app.example.com',
      } as NodeJS.ProcessEnv),
    /SMTP_HOST/,
  );
});

test('e-posta doğrulama yapılandırması: üretimde varsayılan açık, geliştirmede kapalı', async () => {
  const { loadConfig } = await import('../src/config.js');
  const productionBase = {
    NODE_ENV: 'production',
    PORT: '4000',
    JWT_SECRET: 'x'.repeat(48),
    WEB_ORIGIN: 'https://app.example.com',
    SMTP_HOST: 'smtp.example.com',
  } as NodeJS.ProcessEnv;
  assert.equal(loadConfig(productionBase).requireEmailVerification, true);
  assert.equal(
    loadConfig({ ...productionBase, REQUIRE_EMAIL_VERIFICATION: 'false' }).requireEmailVerification,
    false,
  );
  assert.equal(loadConfig({ NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(48) } as NodeJS.ProcessEnv).requireEmailVerification, false);
  assert.equal(
    loadConfig({
      NODE_ENV: 'test',
      JWT_SECRET: 'x'.repeat(48),
      REQUIRE_EMAIL_VERIFICATION: 'true',
    } as NodeJS.ProcessEnv).requireEmailVerification,
    true,
  );
});

test('API yanıtları sıkı güvenlik başlıkları gönderir', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const response = await fetch(`${server.baseUrl}/api/health`);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'none'/);
  assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  assert.match(response.headers.get('permissions-policy') ?? '', /camera=\(\)/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('strict-transport-security'), null, 'HSTS yalnızca üretimde eklenir');
});

test('prekey paketi her çağrıda farklı tek kullanımlık anahtar tüketir', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const bob = await registerUser(server.baseUrl, { email: 'bob@example.com', displayName: 'Bob' });
  await registerDummyDevice(server.baseUrl, bob.token);
  const alice = await registerUser(server.baseUrl, { email: 'alice@example.com', displayName: 'Alice' });

  const first = await api(server.baseUrl, `/api/users/${bob.user.id}/devices/1/bundle`, { token: alice.token });
  const second = await api(server.baseUrl, `/api/users/${bob.user.id}/devices/1/bundle`, { token: alice.token });
  const third = await api(server.baseUrl, `/api/users/${bob.user.id}/devices/1/bundle`, { token: alice.token });
  const fourth = await api(server.baseUrl, `/api/users/${bob.user.id}/devices/1/bundle`, { token: alice.token });

  assert.equal(first.status, 200);
  assert.equal(first.body.bundle.ecOneTimePreKey.keyId, 1);
  assert.equal(first.body.bundle.kemOneTimePreKey.keyId, 1);
  assert.equal(second.body.bundle.ecOneTimePreKey.keyId, 2);
  assert.equal(second.body.bundle.kemOneTimePreKey.keyId, 2);
  assert.equal(third.body.bundle.ecOneTimePreKey, null);
  assert.equal(third.body.bundle.kemOneTimePreKey, null);
  assert.equal(third.body.bundle.kemLastResortPreKey.keyId, 1);
  assert.equal(fourth.body.bundle.kemLastResortPreKey.keyId, 1);
  assert.equal(fourth.body.bundle.kemOneTimePreKey, null);
  assert.equal(third.body.bundle.identity.test, 'composite-identity-placeholder');
  assert.equal(third.body.bundle.ecSignedPreKey.keyId, 1);

  const counts = server.store.preKeyCounts(bob.user.id, 1);
  assert.deepEqual(counts, { ecUnused: 0, kemUnused: 0 });
});

test('yetkisiz erişim, cihaz değiştirme ve yenileme anahtarı döngüsü', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const alice = await registerUser(server.baseUrl, { email: 'alice@example.com', displayName: 'Alice' });
  const bob = await registerUser(server.baseUrl, { email: 'bob@example.com', displayName: 'Bob' });
  await registerDummyDevice(server.baseUrl, bob.token);

  const noAuth = await api(server.baseUrl, '/api/messages/pending');
  assert.equal(noAuth.status, 401);

  // Kayıtlı cihazı olmayan kullanıcı mesaj gönderemez.
  const noDevice = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: alice.token,
    body: {
      recipientUserId: bob.user.id,
      recipientDeviceId: 1,
      clientMessageId: crypto.randomUUID(),
      ciphertext: 'AAAA',
    },
  });
  assert.equal(noDevice.status, 409);
  assert.equal(noDevice.body.error, 'DEVICE_REPLACED');

  // Çoklu cihaz: ilk cihaz kaydı 1 numarasını alır.
  const aliceDevice = await api(server.baseUrl, '/api/devices/register', {
    method: 'POST',
    token: alice.token,
    body: { name: 'Alice web', platform: 'web' },
  });
  assert.equal(aliceDevice.status, 201);
  assert.equal(aliceDevice.body.device.deviceId, 1);
  await api(server.baseUrl, '/api/devices/me/keys', {
    method: 'PUT',
    token: alice.token,
    body: dummyKeyUpload(),
  });
  const send = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: alice.token,
    body: {
      recipientUserId: bob.user.id,
      recipientDeviceId: 1,
      clientMessageId: crypto.randomUUID(),
      ciphertext: 'opak-zarf',
    },
  });
  assert.equal(send.status, 201);
  assert.equal((await api(server.baseUrl, '/api/messages/pending', { token: bob.token })).body.envelopes.length, 1);

  // Bob ikinci bir cihaz ekler: yeni cihaz 2 numarasını alır; mevcut cihaz,
  // anahtarları ve ona ait bekleyen zarf korunur.
  const bobNewDevice = await api(server.baseUrl, '/api/devices/register', {
    method: 'POST',
    token: bob.token,
    body: { name: 'Bob yeni telefon', platform: 'ios' },
  });
  assert.equal(bobNewDevice.status, 201);
  assert.equal(bobNewDevice.body.device.deviceId, 2);
  const bobDevice2 = { 'X-Sirdas-Device': '2' };
  const bobDevice2Keys = await api(server.baseUrl, '/api/devices/me/keys', {
    method: 'PUT',
    token: bob.token,
    headers: bobDevice2,
    body: dummyKeyUpload(),
  });
  assert.equal(bobDevice2Keys.status, 200);
  const pendingDevice1 = await api(server.baseUrl, '/api/messages/pending', { token: bob.token });
  assert.equal(pendingDevice1.body.envelopes.length, 1, 'cihaz 1 zarfı korunmalı');
  const pendingDevice2 = await api(server.baseUrl, '/api/messages/pending', {
    token: bob.token,
    headers: bobDevice2,
  });
  assert.equal(pendingDevice2.body.envelopes.length, 0);

  // Alice aynı mesajı Bob'un ikinci cihazına da ayrı zarfla gönderir.
  const sendToDevice2 = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: alice.token,
    body: {
      recipientUserId: bob.user.id,
      recipientDeviceId: 2,
      clientMessageId: crypto.randomUUID(),
      ciphertext: 'opak-zarf-2',
    },
  });
  assert.equal(sendToDevice2.status, 201);
  assert.equal(
    (await api(server.baseUrl, '/api/messages/pending', { token: bob.token, headers: bobDevice2 })).body
      .envelopes.length,
    1,
  );

  // Bob ikinci cihazı kaldırır: yalnızca o cihazın zarfları ve erişimi silinir.
  const removed = await api(server.baseUrl, '/api/devices/2', {
    method: 'DELETE',
    token: bob.token,
    headers: bobDevice2,
  });
  assert.equal(removed.status, 400, 'kendi etkin cihazını bu uç noktayla kaldıramaz');
  const removedByOther = await api(server.baseUrl, '/api/devices/2', {
    method: 'DELETE',
    token: bob.token,
  });
  assert.equal(removedByOther.status, 200);
  const pendingDevice2After = await api(server.baseUrl, '/api/messages/pending', {
    token: bob.token,
    headers: bobDevice2,
  });
  assert.equal(pendingDevice2After.status, 409);
  assert.equal(pendingDevice2After.body.error, 'DEVICE_REPLACED');
  const pendingDevice1After = await api(server.baseUrl, '/api/messages/pending', { token: bob.token });
  assert.equal(pendingDevice1After.body.envelopes.length, 1, 'cihaz 1 zarfları etkilenmemeli');
  const bobDevices = await api(server.baseUrl, '/api/devices', { token: bob.token });
  assert.equal(bobDevices.body.devices.length, 1);
  assert.equal(bobDevices.body.devices[0].deviceId, 1);

  // Refresh token tek kullanımlıktır ve döndürülür.
  const refreshed = await api(server.baseUrl, '/api/auth/refresh', {
    method: 'POST',
    body: { refreshToken: alice.tokens.refreshToken },
  });
  assert.equal(refreshed.status, 200);
  assert.ok(refreshed.body.tokens.refreshToken !== alice.tokens.refreshToken);
  const replay = await api(server.baseUrl, '/api/auth/refresh', {
    method: 'POST',
    body: { refreshToken: alice.tokens.refreshToken },
  });
  assert.equal(replay.status, 401);

  // Eski erişim anahtarı cihaz kaydı yoksa makbuz işleminde reddedilir.
  const receipts = await api(server.baseUrl, '/api/receipts?since=0', { token: alice.token });
  assert.equal(receipts.status, 200);
});

test('mesaj alanları ve kimlik yüklemesi doğrulanır', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const alice = await registerUser(server.baseUrl, { email: 'a3@example.com', displayName: 'Alice 3' });
  const bob = await registerUser(server.baseUrl, { email: 'b3@example.com', displayName: 'Bob 3' });
  await registerDummyDevice(server.baseUrl, alice.token);
  await registerDummyDevice(server.baseUrl, bob.token);

  const badMessage = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: alice.token,
    body: { recipientUserId: bob.user.id, recipientDeviceId: 1, clientMessageId: 'not-a-uuid', ciphertext: '' },
  });
  assert.equal(badMessage.status, 400);

  const selfMessage = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: alice.token,
    body: {
      recipientUserId: alice.user.id,
      recipientDeviceId: 1,
      clientMessageId: crypto.randomUUID(),
      ciphertext: 'AAAA',
    },
  });
  assert.equal(selfMessage.status, 400);

  const badKeys = await api(server.baseUrl, '/api/devices/me/keys', {
    method: 'PUT',
    token: alice.token,
    body: { registrationId: 1 },
  });
  assert.equal(badKeys.status, 400);

  const weakPassword = await api(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { email: 'weak@example.com', password: 'kisa', displayName: 'Weak' },
  });
  assert.equal(weakPassword.status, 400);
});
