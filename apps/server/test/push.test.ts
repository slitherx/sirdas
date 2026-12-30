import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { WebSocket } from 'ws';
import {
  ExpoPushProvider,
  type PushMessage,
  type PushProvider,
  type PushSendResult,
} from '../src/push.js';
import {
  api,
  registerDummyDevice,
  registerUser,
  startTestServer,
} from './helpers.js';

const VALID_TOKEN = 'ExponentPushToken[test-token-abcdefghij1234567890]';

class FakePushProvider implements PushProvider {
  readonly messages: PushMessage[] = [];

  async send(messages: PushMessage[]): Promise<PushSendResult> {
    this.messages.push(...messages);
    return { successCount: messages.length, failureCount: 0, errors: [] };
  }
}

async function connectBobWs(baseUrl: string, token: string): Promise<WebSocket> {
  const ticket = await api(baseUrl, '/api/ws-ticket', { method: 'POST', token });
  assert.equal(ticket.status, 200);
  const ws = new WebSocket(
    `${baseUrl.replace(/^http/, 'ws')}/ws?ticket=${encodeURIComponent(ticket.body.ticket)}`,
  );
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS ready zaman aşımı')), 5000);
    ws.on('message', (data) => {
      const event = JSON.parse(data.toString()) as { type?: string };
      if (event.type === 'ready') {
        clearTimeout(timer);
        resolve();
      }
    });
    ws.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  return ws;
}

test('çevrimdışı alıcıya içeriksiz push gider; çevrimiçiyken ve token silindiyse gitmez', async (t) => {
  const provider = new FakePushProvider();
  const server = await startTestServer({ pushProvider: provider });
  t.after(async () => server.close());

  const alice = await registerUser(server.baseUrl, { email: 'push-alice@example.com', displayName: 'Alice' });
  const bob = await registerUser(server.baseUrl, { email: 'push-bob@example.com', displayName: 'Bob' });
  await registerDummyDevice(server.baseUrl, alice.token);
  await registerDummyDevice(server.baseUrl, bob.token);

  const register = await api(server.baseUrl, '/api/devices/me/push-token', {
    method: 'POST',
    token: bob.token,
    body: { token: VALID_TOKEN, provider: 'expo' },
  });
  assert.equal(register.status, 200, JSON.stringify(register.body));
  assert.equal(register.body.ok, true);
  assert.equal(server.store.listPushTokens(bob.user.id, 1).length, 1);

  async function sendMessage(ciphertext: string): Promise<string> {
    const response = await api(server.baseUrl, '/api/messages', {
      method: 'POST',
      token: alice.token,
      body: {
        recipientUserId: bob.user.id,
        recipientDeviceId: 1,
        clientMessageId: randomUUID(),
        ciphertext,
      },
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body.envelope.id as string;
  }

  // Bob çevrimdışı: içeriksiz push gitmeli.
  const offlineEnvelopeId = await sendMessage('b3Bhay16YXJmLTE=');
  assert.equal(provider.messages.length, 1);
  assert.equal(provider.messages[0]?.token, VALID_TOKEN);
  assert.deepEqual(provider.messages[0]?.data, {
    type: 'new_message',
    envelopeId: offlineEnvelopeId,
  });
  const serialized = JSON.stringify(provider.messages[0]);
  assert.ok(!serialized.includes('b3Bhay16YXJmLTE='), 'push yükü şifreli metni içermemeli');
  assert.deepEqual(Object.keys(provider.messages[0]?.data ?? {}).sort(), ['envelopeId', 'type']);

  // Bob çevrimiçi: WebSocket teslimi yeterli, push tekrarlanmamalı.
  const ws = await connectBobWs(server.baseUrl, bob.token);
  t.after(() => ws.close());
  await sendMessage('b3Bhay16YXJmLTI=');
  assert.equal(provider.messages.length, 1);

  await new Promise<void>((resolve) => {
    ws.once('close', () => resolve());
    ws.close();
  });

  // Token silinince bir daha push denenmez.
  const removed = await api(server.baseUrl, '/api/devices/me/push-token', {
    method: 'DELETE',
    token: bob.token,
  });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.removed, 1);
  assert.equal(server.store.listPushTokens(bob.user.id, 1).length, 0);

  await sendMessage('b3Bhay16YXJmLTM=');
  assert.equal(provider.messages.length, 1);
});

test('push token kaydı yetki, biçim ve çoklu cihaz kurallarına uyar', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const bob = await registerUser(server.baseUrl, { email: 'push-validate@example.com', displayName: 'Bob' });

  const unauthenticated = await api(server.baseUrl, '/api/devices/me/push-token', {
    method: 'POST',
    body: { token: VALID_TOKEN, provider: 'expo' },
  });
  assert.equal(unauthenticated.status, 401);

  await registerDummyDevice(server.baseUrl, bob.token);

  const invalid = await api(server.baseUrl, '/api/devices/me/push-token', {
    method: 'POST',
    token: bob.token,
    body: { token: 'gecersiz-token', provider: 'expo' },
  });
  assert.equal(invalid.status, 400);

  const wrongProvider = await api(server.baseUrl, '/api/devices/me/push-token', {
    method: 'POST',
    token: bob.token,
    body: { token: VALID_TOKEN, provider: 'fcm' },
  });
  assert.equal(wrongProvider.status, 400);

  const valid = await api(server.baseUrl, '/api/devices/me/push-token', {
    method: 'POST',
    token: bob.token,
    body: { token: VALID_TOKEN, provider: 'expo' },
  });
  assert.equal(valid.status, 200);

  // Yeni cihaz eklemek eski cihazın push token'ını silmez.
  const newDevice = await api(server.baseUrl, '/api/devices/register', {
    method: 'POST',
    token: bob.token,
    body: { name: 'Yeni cihaz', platform: 'android' },
  });
  assert.equal(newDevice.status, 201);
  assert.equal(newDevice.body.device.deviceId, 2);
  assert.equal(server.store.listPushTokens(bob.user.id, 1).length, 1);

  const device2 = { 'X-Sirdas-Device': '2' };
  const second = await api(server.baseUrl, '/api/devices/me/push-token', {
    method: 'POST',
    token: bob.token,
    headers: device2,
    body: { token: 'ExponentPushToken[second-token-abcdefghij123456]', provider: 'expo' },
  });
  assert.equal(second.status, 200);
  assert.equal(server.store.listPushTokens(bob.user.id, 2).length, 1);

  // Cihaz kaldırılınca yalnızca o cihazın push token'ı cascade ile silinir.
  const removeDevice2 = await api(server.baseUrl, '/api/devices/2', {
    method: 'DELETE',
    token: bob.token,
  });
  assert.equal(removeDevice2.status, 200);
  assert.equal(server.store.listPushTokens(bob.user.id, 1).length, 1);
  assert.equal(server.store.listPushTokens(bob.user.id, 2).length, 0);
});

test('ExpoPushProvider genel başlık/gövde gönderir, ticket ve ağ hatalarını sayar', async () => {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchOk: typeof fetch = async (input, init) => {
    requests.push({ url: String(input), init: init ?? {} });
    return new Response(
      JSON.stringify({
        data: [
          { status: 'ok', id: 'ticket-1' },
          { status: 'error', message: 'DeviceNotRegistered' },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const provider = new ExpoPushProvider({
    accessToken: 'expo-test-access-token',
    fetchImpl: fetchOk,
    endpoint: 'https://push.example.test/send',
  });
  const result = await provider.send([
    { token: VALID_TOKEN, data: { type: 'new_message', envelopeId: 'envelope-1' } },
    { token: VALID_TOKEN, data: { type: 'new_message', envelopeId: 'envelope-2' } },
  ]);
  assert.equal(result.successCount, 1);
  assert.equal(result.failureCount, 1);
  assert.ok(result.errors.some((error) => error.includes('DeviceNotRegistered')));

  assert.equal(requests.length, 1);
  const request = requests[0]!;
  assert.equal(request.url, 'https://push.example.test/send');
  assert.equal(request.init.method, 'POST');
  const headers = request.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, 'Bearer expo-test-access-token');
  assert.equal(headers['Content-Type'], 'application/json');

  const payload = JSON.parse(String(request.init.body)) as {
    to: string;
    title: string;
    body: string;
    data: Record<string, unknown>;
    channelId: string;
  }[];
  assert.equal(payload.length, 2);
  for (const message of payload) {
    assert.equal(message.to, VALID_TOKEN);
    assert.equal(message.title, 'Sırdaş');
    assert.equal(message.body, 'Yeni bir mesajınız var.');
    assert.equal(message.channelId, 'messages');
    assert.deepEqual(Object.keys(message.data).sort(), ['envelopeId', 'type']);
    assert.equal(message.data.type, 'new_message');
  }
  assert.ok(!JSON.stringify(payload).includes('Merhaba'), 'push yükünde düz metin olmamalı');

  const failingNetwork = new ExpoPushProvider({
    endpoint: 'https://push.example.test/send',
    fetchImpl: async () => {
      throw new Error('ağ yok');
    },
  });
  const networkResult = await failingNetwork.send([
    { token: VALID_TOKEN, data: { type: 'new_message', envelopeId: 'envelope-3' } },
  ]);
  assert.equal(networkResult.failureCount, 1);
  assert.deepEqual(networkResult.errors, ['PUSH_NETWORK_ERROR']);

  const failingHttp = new ExpoPushProvider({
    endpoint: 'https://push.example.test/send',
    fetchImpl: async () => new Response('nope', { status: 503 }),
  });
  const httpResult = await failingHttp.send([
    { token: VALID_TOKEN, data: { type: 'new_message', envelopeId: 'envelope-4' } },
  ]);
  assert.equal(httpResult.failureCount, 1);
  assert.deepEqual(httpResult.errors, ['PUSH_HTTP_503']);
});

test('çıkış yalnızca o cihazı ve push token\'ını temizler; diğer kullanıcı etkilenmez', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const bob = await registerUser(server.baseUrl, { email: 'push-logout-bob@example.com', displayName: 'Bob' });
  const alice = await registerUser(server.baseUrl, { email: 'push-logout-alice@example.com', displayName: 'Alice' });
  await registerDummyDevice(server.baseUrl, bob.token);
  await registerDummyDevice(server.baseUrl, alice.token);

  const bobToken = 'ExponentPushToken[bob-token-abcdefghij1234567890]';
  const aliceToken = 'ExponentPushToken[alice-token-abcdefghij1234567890]';
  for (const [token, pushToken] of [
    [bob.token, bobToken],
    [alice.token, aliceToken],
  ] as const) {
    const result = await api(server.baseUrl, '/api/devices/me/push-token', {
      method: 'POST',
      token,
      body: { token: pushToken, provider: 'expo' },
    });
    assert.equal(result.status, 200);
  }
  assert.equal(server.store.listPushTokens(bob.user.id, 1).length, 1);
  assert.equal(server.store.listPushTokens(alice.user.id, 1).length, 1);

  // Cihaza bağlı oturum token'ı al (refresh, X-Sirdas-Device ile bağlanır).
  const bound = await api(server.baseUrl, '/api/auth/refresh', {
    method: 'POST',
    body: { refreshToken: bob.tokens.refreshToken },
    headers: { 'X-Sirdas-Device': '1' },
  });
  assert.equal(bound.status, 200);
  const logout = await api(server.baseUrl, '/api/auth/logout', {
    method: 'POST',
    body: { refreshToken: bound.body.tokens.refreshToken },
  });
  assert.equal(logout.status, 204);
  assert.equal(server.store.listPushTokens(bob.user.id, 1).length, 0);
  assert.equal(server.store.listDevices(bob.user.id).length, 0);
  assert.equal(server.store.listPushTokens(alice.user.id, 1).length, 1);
});

test('aynı push token başka bir cihaza kaydedilince eski cihazdan taşınır', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const bob = await registerUser(server.baseUrl, { email: 'push-move-bob@example.com', displayName: 'Bob' });
  const alice = await registerUser(server.baseUrl, { email: 'push-move-alice@example.com', displayName: 'Alice' });
  await registerDummyDevice(server.baseUrl, bob.token);
  await registerDummyDevice(server.baseUrl, alice.token);

  const bobRegister = await api(server.baseUrl, '/api/devices/me/push-token', {
    method: 'POST',
    token: bob.token,
    body: { token: VALID_TOKEN, provider: 'expo' },
  });
  assert.equal(bobRegister.status, 200);
  const aliceRegister = await api(server.baseUrl, '/api/devices/me/push-token', {
    method: 'POST',
    token: alice.token,
    body: { token: VALID_TOKEN, provider: 'expo' },
  });
  assert.equal(aliceRegister.status, 200);

  assert.equal(server.store.listPushTokens(bob.user.id, 1).length, 0);
  assert.deepEqual(server.store.listPushTokens(alice.user.id, 1), [
    { token: VALID_TOKEN, provider: 'expo' },
  ]);
});
