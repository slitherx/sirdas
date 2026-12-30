import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { inMemoryStore } from '@open-e2ee/signal-protocol-sdk/local/store/memory';
import type { Ciphertext } from '@open-e2ee/signal-protocol-sdk';
import {
  createApiClient,
  createTokenStore,
  PreKeyMaintainer,
  type AsyncKeyValueStore,
  type SignalSessionManager,
} from '@sirdas/client-core';
import { asPreKeyBundle, createE2eeClient, createPreKeyUpload } from '@sirdas/e2ee';
import type { AuthResponse, EnvelopeDto, PreKeyStatusDto } from '@sirdas/shared';
import {
  api,
  dummyKeyUpload,
  registerDummyDevice,
  registerUser,
  startTestServer,
} from './helpers.js';

test('prekey durumu ve tek kullanımlık ekleme uç noktaları doğru çalışır', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const bob = await registerUser(server.baseUrl, { email: 'prekey-api-bob@example.com', displayName: 'Bob' });

  const unauthenticated = await api(server.baseUrl, '/api/devices/me/prekeys');
  assert.equal(unauthenticated.status, 401);

  await registerDummyDevice(server.baseUrl, bob.token);
  const initial = await api(server.baseUrl, '/api/devices/me/prekeys', { token: bob.token });
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.body, {
    ecOneTimeCount: 2,
    kemOneTimeCount: 2,
    maxEcKeyId: 2,
    maxKemKeyId: 2,
  });

  const payload = {
    ecOneTimePreKeys: [
      { keyId: 3, publicKey: 'ZWMteWVuaS0z' },
      { keyId: 4, publicKey: 'ZWMteWVuaS00' },
    ],
    kemOneTimePreKeys: [
      { keyId: 3, publicKey: 'a2VtLXllbmktMw==', signature: 'c2lnLTM=' },
      { keyId: 4, publicKey: 'a2VtLXllbmktNA==', signature: 'c2lnLTQ=' },
    ],
  };
  const added = await api(server.baseUrl, '/api/devices/me/one-time-prekeys', {
    method: 'POST',
    token: bob.token,
    body: payload,
  });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.ok, true);
  assert.deepEqual(added.body.counts, { ecAdded: 2, kemAdded: 2 });
  assert.deepEqual(added.body.status, {
    ecOneTimeCount: 4,
    kemOneTimeCount: 4,
    maxEcKeyId: 4,
    maxKemKeyId: 4,
  });

  // Aynı ID'ler tekrar eklenirse sessizce atlanır; mükerrer kayıt oluşmaz.
  const duplicate = await api(server.baseUrl, '/api/devices/me/one-time-prekeys', {
    method: 'POST',
    token: bob.token,
    body: payload,
  });
  assert.equal(duplicate.status, 200);
  assert.deepEqual(duplicate.body.counts, { ecAdded: 0, kemAdded: 0 });

  // Bir paket tüketimi sayıları düşürür, max ID değişmez.
  const alice = await registerUser(server.baseUrl, { email: 'prekey-api-alice@example.com', displayName: 'Alice' });
  const bundle = await api(server.baseUrl, `/api/users/${bob.user.id}/devices/1/bundle`, {
    token: alice.token,
  });
  assert.equal(bundle.status, 200);
  assert.equal(bundle.body.bundle.ecOneTimePreKey.keyId, 1);
  assert.equal(bundle.body.bundle.kemOneTimePreKey.keyId, 1);
  const afterFetch = await api(server.baseUrl, '/api/devices/me/prekeys', { token: bob.token });
  assert.deepEqual(afterFetch.body, {
    ecOneTimeCount: 3,
    kemOneTimeCount: 3,
    maxEcKeyId: 4,
    maxKemKeyId: 4,
  });

  const invalid = await api(server.baseUrl, '/api/devices/me/one-time-prekeys', {
    method: 'POST',
    token: bob.token,
    body: { ecOneTimePreKeys: [{ keyId: -1, publicKey: '' }], kemOneTimePreKeys: [] },
  });
  assert.equal(invalid.status, 400);
});

test('gerçek SDK ile prekey havuzu yenilenir ve yeni prekey\'lerle şifreli mesaj çözülür', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const bobAuth = await registerUser(server.baseUrl, { email: 'prekey-e2e-bob@example.com', displayName: 'Bob' });
  const bobDevice = await api(server.baseUrl, '/api/devices/register', {
    method: 'POST',
    token: bobAuth.token,
    body: { name: 'Prekey test', platform: 'web' },
  });
  assert.equal(bobDevice.status, 201);

  const bobStorage = inMemoryStore();
  const bobClient = await createE2eeClient({ userId: bobAuth.user.id, deviceId: 1, storage: bobStorage });
  const initialUpload = await createPreKeyUpload(bobStorage, { ecOneTimeCount: 5, kemOneTimeCount: 2 });
  const uploaded = await api(server.baseUrl, '/api/devices/me/keys', {
    method: 'PUT',
    token: bobAuth.token,
    body: initialUpload,
  });
  assert.equal(uploaded.status, 200);
  t.after(async () => {
    await bobClient.stop();
  });

  // Bob'un kendi token'ıyla beş paket tüket: hem EC hem KEM tek kullanımlık
  // havuzu biter (KEM tükendikten sonra paketler son çare KEM ile döner).
  for (let index = 0; index < 5; index += 1) {
    const consumed = await api(server.baseUrl, `/api/users/${bobAuth.user.id}/devices/1/bundle`, {
      token: bobAuth.token,
    });
    assert.equal(consumed.status, 200);
  }
  const drained = await api(server.baseUrl, '/api/devices/me/prekeys', { token: bobAuth.token });
  assert.equal(drained.body.ecOneTimeCount, 0);
  assert.equal(drained.body.kemOneTimeCount, 0);

  // PreKeyMaintainer gerçek API istemcisi + gerçek SDK deposuyla çalışır.
  const data = new Map<string, string>();
  const kv: AsyncKeyValueStore = {
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
  const tokenStore = createTokenStore(kv);
  await tokenStore.save(bobAuth.tokens);
  const apiClient = createApiClient({ baseUrl: server.baseUrl, tokenStore });
  const signal = {
    getSession: () => ({
      userId: bobAuth.user.id,
      deviceId: 1,
      storage: bobStorage,
      client: bobClient,
    }),
  } as unknown as SignalSessionManager;
  const maintainer = new PreKeyMaintainer(
    { api: apiClient, signal },
    { lowEcThreshold: 1, lowKemThreshold: 1, refillEcCount: 5, refillKemCount: 2 },
  );

  const result = await maintainer.ensure();
  assert.equal(result.replenished, true);
  assert.equal(result.addedEc, 5);
  assert.equal(result.addedKem, 2);
  assert.deepEqual(result.before, {
    ecOneTimeCount: 0,
    kemOneTimeCount: 0,
    maxEcKeyId: 4,
    maxKemKeyId: 1,
  });
  assert.deepEqual(result.after, {
    ecOneTimeCount: 5,
    kemOneTimeCount: 2,
    maxEcKeyId: 9,
    maxKemKeyId: 3,
  });

  // Stok yeterliyken ikinci çağrı yeni anahtar üretmez.
  const second = await maintainer.ensure();
  assert.equal(second.replenished, false);
  assert.equal(second.addedEc, 0);
  assert.equal(second.addedKem, 0);
  assert.deepEqual(second.after, result.after);

  // Yeni bir kullanıcı, yenilenen KEM prekey'i (keyId 2) içeren paketle oturum kurar.
  const carolAuth = await registerUser(server.baseUrl, { email: 'prekey-e2e-carol@example.com', displayName: 'Carol' });
  const carolDevice = await api(server.baseUrl, '/api/devices/register', {
    method: 'POST',
    token: carolAuth.token,
    body: { name: 'Carol test', platform: 'web' },
  });
  assert.equal(carolDevice.status, 201);
  const carolStorage = inMemoryStore();
  const carolClient = await createE2eeClient({ userId: carolAuth.user.id, deviceId: 1, storage: carolStorage });
  t.after(async () => {
    await carolClient.stop();
  });

  const freshBundle = await api(server.baseUrl, `/api/users/${bobAuth.user.id}/devices/1/bundle`, {
    token: carolAuth.token,
  });
  assert.equal(freshBundle.status, 200);
  assert.equal(freshBundle.body.bundle.kemOneTimePreKey.keyId, 2, 'yenilenen KEM prekey kullanılmalı');
  await carolClient.establishSession(
    { userId: bobAuth.user.id, deviceId: 1 },
    asPreKeyBundle(freshBundle.body.bundle),
  );
  const plaintext = 'Prekey yenilemesinden sonra yeni oturum mesajı. ' + randomUUID();
  const ciphertext = await carolClient.encryptMessage({ userId: bobAuth.user.id, deviceId: 1 }, plaintext);
  const sent = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: carolAuth.token,
    body: {
      recipientUserId: bobAuth.user.id,
      recipientDeviceId: 1,
      clientMessageId: randomUUID(),
      ciphertext,
    },
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));

  const pending = await api(server.baseUrl, '/api/messages/pending', { token: bobAuth.token });
  assert.equal(pending.status, 200);
  const envelope = (pending.body.envelopes as EnvelopeDto[]).find(
    (item) => item.id === sent.body.envelope.id,
  );
  assert.ok(envelope);
  const decrypted = await bobClient.decryptMessage(
    { userId: carolAuth.user.id, deviceId: 1 },
    envelope.ciphertext as Ciphertext,
  );
  assert.equal(decrypted, plaintext);

  const finalStatus = (await apiClient.getPreKeyStatus()) as PreKeyStatusDto;
  assert.equal(finalStatus.kemOneTimeCount, 1);
  assert.equal(finalStatus.maxKemKeyId, 3);
});
