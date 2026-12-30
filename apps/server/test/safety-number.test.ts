import assert from 'node:assert/strict';
import test from 'node:test';
import { createCompositeIdentityV1 } from '@open-e2ee/signal-protocol-sdk/keys';
import { inMemoryStore } from '@open-e2ee/signal-protocol-sdk/local/store/memory';
import { createE2eeClient, createPreKeyUpload } from '@sirdas/e2ee';
import {
  PeerSecurityTracker,
  createApiClient,
  createTokenStore,
  type AsyncKeyValueStore,
  type MessageStore,
} from '@sirdas/client-core';
import { api, registerUser, startTestServer } from './helpers.js';

function memoryMessageStore(): MessageStore {
  const meta = new Map<string, unknown>();
  return {
    loadMessages: async () => [],
    putMessage: async () => undefined,
    getMeta: async <T>(key: string) => (meta.has(key) ? (meta.get(key) as T) : null),
    setMeta: async (key: string, value: unknown) => {
      meta.set(key, value);
    },
    clear: async () => {
      meta.clear();
    },
  };
}

function memoryKv(): AsyncKeyValueStore {
  const data = new Map<string, string>();
  return {
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async (key) => {
      data.delete(key);
    },
  };
}

interface RealUser {
  id: string;
  email: string;
  storage: ReturnType<typeof inMemoryStore>;
  messageStore: MessageStore;
  tracker: PeerSecurityTracker;
  localIdentity: ReturnType<typeof createCompositeIdentityV1>;
  stop: () => Promise<void>;
}

async function setupRealUser(
  server: Awaited<ReturnType<typeof startTestServer>>,
  email: string,
  displayName: string,
): Promise<RealUser> {
  const auth = await registerUser(server.baseUrl, { email, displayName });
  const registered = await api(server.baseUrl, '/api/devices/register', {
    method: 'POST',
    token: auth.token,
    body: { name: 'Güvenlik numarası testi', platform: 'web' },
  });
  assert.equal(registered.status, 201);
  const storage = inMemoryStore();
  const client = await createE2eeClient({ userId: auth.user.id, deviceId: 1, storage });
  const upload = await createPreKeyUpload(storage, { ecOneTimeCount: 3, kemOneTimeCount: 2 });
  const uploaded = await api(server.baseUrl, '/api/devices/me/keys', {
    method: 'PUT',
    token: auth.token,
    body: upload,
  });
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
  const kv = memoryKv();
  const tokenStore = createTokenStore(kv);
  await tokenStore.save(auth.tokens);
  const apiClient = createApiClient({ baseUrl: server.baseUrl, tokenStore });
  const messageStore = memoryMessageStore();
  const tracker = new PeerSecurityTracker({
    userId: auth.user.id,
    api: apiClient,
    messageStore,
  });
  const localIdentity = createCompositeIdentityV1((await storage.getIdentityKey())!);
  return {
    id: auth.user.id,
    email,
    storage,
    messageStore,
    tracker,
    localIdentity,
    stop: async () => {
      await client.stop();
    },
  };
}

/** Bob'un kimliğini sıfırlar ve sunucuya yeni kimlik/prekey paketini yükler. */
async function resetUserIdentity(
  server: Awaited<ReturnType<typeof startTestServer>>,
  user: RealUser,
): Promise<{ storage: ReturnType<typeof inMemoryStore>; localIdentity: ReturnType<typeof createCompositeIdentityV1>; stop: () => Promise<void> }> {
  const auth = await api(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: user.email, password: 'correct-horse-battery' },
  });
  assert.equal(auth.status, 200);
  const storage = inMemoryStore();
  const client = await createE2eeClient({ userId: user.id, deviceId: 1, storage });
  const upload = await createPreKeyUpload(storage, { ecOneTimeCount: 3, kemOneTimeCount: 2 });
  const uploaded = await api(server.baseUrl, '/api/devices/me/keys', {
    method: 'PUT',
    token: auth.body.tokens.accessToken,
    body: upload,
  });
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
  return {
    storage,
    localIdentity: createCompositeIdentityV1((await storage.getIdentityKey())!),
    stop: async () => {
      await client.stop();
    },
  };
}

test('güvenlik numarası iki tarafta aynıdır; doğrulama kalıcıdır ve kaldırılabilir', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const alice = await setupRealUser(server, 'safety-alice@example.com', 'Alice');
  const bob = await setupRealUser(server, 'safety-bob@example.com', 'Bob');
  t.after(async () => {
    await alice.stop();
    await bob.stop();
  });

  const aliceView = await alice.tracker.safetyNumber(bob.id, alice.localIdentity);
  const bobView = await bob.tracker.safetyNumber(alice.id, bob.localIdentity);
  assert.equal(aliceView.numeric, bobView.numeric, 'güvenlik numarası iki tarafta aynı olmalı');
  assert.equal(aliceView.emojis, bobView.emojis);
  assert.equal(aliceView.hex, bobView.hex);
  assert.match(aliceView.numeric.replace(/\s+/g, ''), /^\d{60}$/);
  assert.equal(aliceView.numeric.replace(/\s+/g, '').length, 60);
  assert.ok(aliceView.qrData.length > 10, 'doğrulama QR verisi üretilmeli');
  assert.equal(aliceView.verified, false);
  assert.equal(aliceView.changed, false, 'ilk görülen kimlik değişiklik uyarısı üretmemeli');
  assert.equal(bobView.verified, false);

  const verified = await alice.tracker.verify(bob.id, alice.localIdentity);
  assert.equal(verified.verified, true);
  assert.equal(verified.changed, false);
  assert.equal((await alice.tracker.state())[bob.id]?.verified, true);

  // Yeniden yükleme: aynı mesaj deposuyla yeni izleyici doğrulamayı korur.
  const reloaded = new PeerSecurityTracker({
    userId: alice.id,
    api: createApiClient({
      baseUrl: server.baseUrl,
      tokenStore: createTokenStore(memoryKv()),
    }),
    messageStore: alice.messageStore,
  });
  const persistedState = await reloaded.state();
  assert.equal(persistedState[bob.id]?.verified, true, 'doğrulama yeniden yüklemede korunmalı');

  const unverified = await alice.tracker.unverify(bob.id, alice.localIdentity);
  assert.equal(unverified.verified, false);
  assert.equal((await alice.tracker.state())[bob.id]?.verified, false);
});

test('kimlik değişince güvenlik numarası değişir, doğrulama düşer ve değişiklik uyarısı işaretlenir', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const alice = await setupRealUser(server, 'safety-change-alice@example.com', 'Alice');
  const bob = await setupRealUser(server, 'safety-change-bob@example.com', 'Bob');
  t.after(async () => {
    await alice.stop();
    await bob.stop();
  });

  const before = await alice.tracker.safetyNumber(bob.id, alice.localIdentity);
  assert.equal(before.changed, false);
  await alice.tracker.verify(bob.id, alice.localIdentity);
  assert.equal((await alice.tracker.state())[bob.id]?.verified, true);

  // Bob'un cihazı yeni bir kimlikle yeniden kaydolur (ör. yerel veri kaybı).
  const bobNew = await resetUserIdentity(server, bob);
  t.after(async () => bobNew.stop());

  const after = await alice.tracker.safetyNumber(bob.id, alice.localIdentity);
  assert.notEqual(after.numeric, before.numeric, 'kimlik değişince güvenlik numarası değişmeli');
  assert.equal(after.changed, true, 'değişiklik uyarısı işaretlenmeli');
  assert.ok(after.changedAt, 'değişiklik zamanı kaydedilmeli');
  assert.equal(after.verified, false, 'önceki doğrulama düşmeli');
  const state = (await alice.tracker.state())[bob.id];
  assert.equal(state?.verified, false);
  assert.equal(state?.changed, true);

  // Bob'un yeni cihazı aynı yeni numarayı görür.
  const bobView = await bob.tracker.safetyNumber(alice.id, bobNew.localIdentity);
  assert.equal(bobView.numeric, after.numeric, 'yeni kimlikle iki taraf aynı numarayı hesaplamalı');

  // Kullanıcı yeni numarayı doğrularsa uyarı kalkar.
  const reverified = await alice.tracker.verify(bob.id, alice.localIdentity);
  assert.equal(reverified.verified, true);
  assert.equal(reverified.changed, false);
  assert.equal(reverified.changedAt, null);
  const clearedState = (await alice.tracker.state())[bob.id];
  assert.equal(clearedState?.verified, true);
  assert.equal(clearedState?.changed, false);
});
