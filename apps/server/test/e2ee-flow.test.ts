import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { WebSocket } from 'ws';
import {
  createE2eeClient,
  createPreKeyUpload,
  asPreKeyBundle,
  type E2eeClient,
  type SignalProtocolLocalStore,
} from '@sirdas/e2ee';
import type { Ciphertext } from '@open-e2ee/signal-protocol-sdk';
import { inMemoryStore } from '@open-e2ee/signal-protocol-sdk/local/store/memory';
import type { EnvelopeDto, ReceiptEventDto } from '@sirdas/shared';
import { api, registerUser, startTestServer, type TestServer } from './helpers.js';

interface WsProbe {
  ws: WebSocket;
  waitFor: (type: string, predicate?: (event: any) => boolean, timeoutMs?: number) => Promise<any>;
  close: () => void;
}

function openWs(url: string): WsProbe {
  const ws = new WebSocket(url);
  const queue: any[] = [];
  const listeners: ((event: any) => void)[] = [];
  ws.on('message', (data) => {
    const event = JSON.parse(data.toString()) as any;
    queue.push(event);
    for (const listener of [...listeners]) listener(event);
  });
  return {
    ws,
    waitFor(type, predicate = () => true, timeoutMs = 5000) {
      const existingIndex = queue.findIndex((event) => event.type === type && predicate(event));
      if (existingIndex >= 0) {
        return Promise.resolve(queue.splice(existingIndex, 1)[0]);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const index = listeners.indexOf(listener);
          if (index >= 0) listeners.splice(index, 1);
          reject(new Error(`WebSocket olayı beklenirken zaman aşımı: ${type}`));
        }, timeoutMs);
        const listener = (event: any) => {
          if (event.type !== type || !predicate(event)) return;
          clearTimeout(timer);
          const index = listeners.indexOf(listener);
          if (index >= 0) listeners.splice(index, 1);
          resolve(event);
        };
        listeners.push(listener);
      });
    },
    close() {
      ws.close();
    },
  };
}

interface E2eeUser {
  userId: string;
  token: string;
  storage: SignalProtocolLocalStore;
  client: E2eeClient;
}

async function setupE2eeUser(
  server: TestServer,
  input: { email: string; displayName: string },
): Promise<E2eeUser> {
  const auth = await registerUser(server.baseUrl, input);
  const deviceResponse = await api(server.baseUrl, '/api/devices/register', {
    method: 'POST',
    token: auth.token,
    body: { name: 'Entegrasyon testi', platform: 'web' },
  });
  assert.equal(deviceResponse.status, 201);

  const storage = inMemoryStore();
  const client = await createE2eeClient({
    userId: auth.user.id,
    deviceId: 1,
    storage,
  });
  const upload = await createPreKeyUpload(storage, { ecOneTimeCount: 5, kemOneTimeCount: 2 });
  const uploadResponse = await api(server.baseUrl, '/api/devices/me/keys', {
    method: 'PUT',
    token: auth.token,
    body: upload,
  });
  assert.equal(uploadResponse.status, 200, JSON.stringify(uploadResponse.body));
  return { userId: auth.user.id, token: auth.token, storage, client };
}

async function connectUser(server: TestServer, token: string): Promise<WsProbe> {
  const ticketResponse = await api(server.baseUrl, '/api/ws-ticket', { method: 'POST', token });
  assert.equal(ticketResponse.status, 200);
  const wsUrl = `${server.baseUrl.replace(/^http/, 'ws')}/ws?ticket=${encodeURIComponent(ticketResponse.body.ticket)}`;
  const probe = openWs(wsUrl);
  const ready = await probe.waitFor('ready');
  assert.equal(ready.type, 'ready');
  return probe;
}

test('iki kullanıcı kendi sunucumuz üzerinden gerçek uçtan uca şifreli mesajlaşır', async (t) => {
  const server = await startTestServer();

  const alice = await setupE2eeUser(server, { email: 'alice@example.com', displayName: 'Alice' });
  const bob = await setupE2eeUser(server, { email: 'bob@example.com', displayName: 'Bob' });

  const aliceWs = await connectUser(server, alice.token);
  const bobWs = await connectUser(server, bob.token);
  t.after(async () => {
    aliceWs.close();
    bobWs.close();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await Promise.all([alice.client.stop(), bob.client.stop()]);
    await server.close();
  });

  // Alice, Bob'un açık cihaz kimliğini ve prekey paketini sunucudan alır.
  const devicesResponse = await api(server.baseUrl, `/api/users/${bob.userId}/devices`, {
    token: alice.token,
  });
  assert.equal(devicesResponse.status, 200);
  assert.equal(devicesResponse.body.devices.length, 1);
  assert.equal(devicesResponse.body.devices[0].deviceId, 1);

  const bundleResponse = await api(server.baseUrl, `/api/users/${bob.userId}/devices/1/bundle`, {
    token: alice.token,
  });
  assert.equal(bundleResponse.status, 200);
  const bobAddress = { userId: bob.userId, deviceId: 1 };
  const aliceAddress = { userId: alice.userId, deviceId: 1 };
  await alice.client.establishSession(bobAddress, asPreKeyBundle(bundleResponse.body.bundle));

  // --- Alice -> Bob ---
  const secret = 'Merhaba Bob; bu metin sunucuda asla düz okunmamalı. ' + randomUUID();
  const ciphertext = await alice.client.encryptMessage(bobAddress, secret);
  assert.equal(typeof ciphertext, 'string');
  assert.ok(ciphertext.length > 100);
  assert.ok(!ciphertext.includes('Merhaba'));

  const clientMessageId = randomUUID();
  const sendResponse = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: alice.token,
    body: {
      recipientUserId: bob.userId,
      recipientDeviceId: 1,
      clientMessageId,
      ciphertext,
    },
  });
  assert.equal(sendResponse.status, 201, JSON.stringify(sendResponse.body));
  const sentEnvelope = sendResponse.body.envelope as EnvelopeDto;
  assert.equal(sentEnvelope.clientMessageId, clientMessageId);
  assert.equal(sentEnvelope.ciphertext, ciphertext);

  // Sunucuda saklanan zarf yalnızca şifreli metindir.
  const stored = server.store.getEnvelopeRow(sentEnvelope.id);
  assert.ok(stored);
  assert.equal(stored.ciphertext, ciphertext);
  assert.ok(!stored.ciphertext.includes('Merhaba Bob'));
  assert.ok(!JSON.stringify(stored).includes(secret));

  // Bob çevrimiçiyse WebSocket üzerinden zarfı anında alır.
  const pushed = await bobWs.waitFor('message', (event) => event.envelope.id === sentEnvelope.id);
  assert.equal(pushed.envelope.clientMessageId, clientMessageId);

  // Çevrimdışı/yeniden bağlanma için bekleyen kuyruk da aynı zarfı verir.
  const pendingResponse = await api(server.baseUrl, '/api/messages/pending', { token: bob.token });
  assert.equal(pendingResponse.status, 200);
  assert.equal(pendingResponse.body.envelopes.length, 1);
  const pendingEnvelope = pendingResponse.body.envelopes[0] as EnvelopeDto;
  assert.equal(pendingEnvelope.id, sentEnvelope.id);

  const decrypted = await bob.client.decryptMessage(aliceAddress, pendingEnvelope.ciphertext as Ciphertext);
  assert.equal(decrypted, secret);

  // Teslim ve okundu makbuzları sunucudan Alice'e gerçek zamanlı döner.
  const deliveredResponse = await api(server.baseUrl, `/api/messages/${sentEnvelope.id}/delivered`, {
    method: 'POST',
    token: bob.token,
  });
  assert.equal(deliveredResponse.status, 200);
  // Teslimden sonra sunucu şifreli metni de saklamaz; yalnızca metadata kalır.
  assert.equal(server.store.getEnvelopeRow(sentEnvelope.id)?.ciphertext, '');
  assert.equal(server.store.getEnvelopeRow(sentEnvelope.id)?.delivered_at !== null, true);
  const deliveredEvent = await aliceWs.waitFor(
    'receipt',
    (event) => event.event.messageId === sentEnvelope.id && event.event.status === 'delivered',
  );
  assert.equal(deliveredEvent.event.clientMessageId, clientMessageId);

  const readResponse = await api(server.baseUrl, `/api/messages/${sentEnvelope.id}/read`, {
    method: 'POST',
    token: bob.token,
  });
  assert.equal(readResponse.status, 200);
  const readEvent = await aliceWs.waitFor(
    'receipt',
    (event) => event.event.messageId === sentEnvelope.id && event.event.status === 'read',
  );
  assert.ok(readEvent.event.seq > deliveredEvent.event.seq);

  // Yeniden bağlanan Alice kaçırdığı makbuzları seq tabanlı olarak yakalar.
  const receiptsResponse = await api(server.baseUrl, '/api/receipts?since=0', { token: alice.token });
  assert.equal(receiptsResponse.status, 200);
  const statuses = (receiptsResponse.body.events as ReceiptEventDto[]).map((event) => event.status);
  assert.deepEqual(statuses, ['delivered', 'read']);

  // --- Bob -> Alice (Double Ratchet ile yanıt) ---
  const replyPlain = 'Mesaj bana ulaştı Alice; yanıt da şifreli. ' + randomUUID();
  const replyCiphertext = await bob.client.encryptMessage(aliceAddress, replyPlain);
  const replyMessageId = randomUUID();
  const replyResponse = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: bob.token,
    body: {
      recipientUserId: alice.userId,
      recipientDeviceId: 1,
      clientMessageId: replyMessageId,
      ciphertext: replyCiphertext,
    },
  });
  assert.equal(replyResponse.status, 201, JSON.stringify(replyResponse.body));
  const replyEnvelope = replyResponse.body.envelope as EnvelopeDto;

  const pushedToAlice = await aliceWs.waitFor('message', (event) => event.envelope.id === replyEnvelope.id);
  const alicePending = await api(server.baseUrl, '/api/messages/pending', { token: alice.token });
  assert.equal(alicePending.status, 200);
  assert.ok(
    (alicePending.body.envelopes as EnvelopeDto[]).some((envelope) => envelope.id === replyEnvelope.id),
  );
  assert.equal(
    await alice.client.decryptMessage(bobAddress, pushedToAlice.envelope.ciphertext as Ciphertext),
    replyPlain,
  );
  assert.equal(await bob.client.hasSession(aliceAddress), true);
  assert.equal(await alice.client.hasSession(bobAddress), true);
});

test('aynı clientMessageId ile tekrar gönderim tek zarf üretir', async (t) => {
  const server = await startTestServer();

  const alice = await setupE2eeUser(server, { email: 'a2@example.com', displayName: 'Alice 2' });
  const bob = await setupE2eeUser(server, { email: 'b2@example.com', displayName: 'Bob 2' });
  t.after(async () => {
    await Promise.all([alice.client.stop(), bob.client.stop()]);
    await server.close();
  });

  const bundle = await api(server.baseUrl, `/api/users/${bob.userId}/devices/1/bundle`, {
    token: alice.token,
  });
  assert.equal(bundle.status, 200);
  await alice.client.establishSession(
    { userId: bob.userId, deviceId: 1 },
    asPreKeyBundle(bundle.body.bundle),
  );
  const ciphertext = await alice.client.encryptMessage({ userId: bob.userId, deviceId: 1 }, 'tekrar testi');
  const clientMessageId = randomUUID();
  const payload = {
    recipientUserId: bob.userId,
    recipientDeviceId: 1,
    clientMessageId,
    ciphertext,
  };
  const first = await api(server.baseUrl, '/api/messages', { method: 'POST', token: alice.token, body: payload });
  const second = await api(server.baseUrl, '/api/messages', { method: 'POST', token: alice.token, body: payload });
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.equal(first.body.envelope.id, second.body.envelope.id);

  const pending = await api(server.baseUrl, '/api/messages/pending', { token: bob.token });
  assert.equal(pending.body.envelopes.length, 1);
});
