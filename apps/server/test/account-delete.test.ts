import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { WebSocket } from 'ws';
import { api, dummyKeyUpload, registerDummyDevice, registerUser, startTestServer } from './helpers.js';

const VALID_PUSH_TOKEN = 'ExponentPushToken[account-delete-test-1234567890]';

test('hesap silme parola doğrulaması ve yetki kontrolü yapar', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const bob = await registerUser(server.baseUrl, { email: 'delete-auth@example.com', displayName: 'Bob' });
  await registerDummyDevice(server.baseUrl, bob.token);

  const unauthenticated = await api(server.baseUrl, '/api/account/delete', {
    method: 'POST',
    body: { password: 'correct-horse-battery' },
  });
  assert.equal(unauthenticated.status, 401);

  const malformed = await api(server.baseUrl, '/api/account/delete', {
    method: 'POST',
    token: bob.token,
    body: {},
  });
  assert.equal(malformed.status, 400);

  const wrongPassword = await api(server.baseUrl, '/api/account/delete', {
    method: 'POST',
    token: bob.token,
    body: { password: 'yanlis-parola-123' },
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.body.error, 'INVALID_PASSWORD');
  assert.ok(server.store.findUserById(bob.user.id), 'yanlış parola hesabı silmemeli');

  // Doğru parola ile silme; aynı token artık geçersiz.
  const deleted = await api(server.baseUrl, '/api/account/delete', {
    method: 'POST',
    token: bob.token,
    body: { password: 'correct-horse-battery' },
  });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal(deleted.body.ok, true);
  assert.equal(server.store.findUserById(bob.user.id), null);

  const me = await api(server.baseUrl, '/api/me', { token: bob.token });
  assert.equal(me.status, 401);
});

test('hesap silme kullanıcı verilerini temizler, diğer kullanıcılara dokunmaz', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const alice = await registerUser(server.baseUrl, { email: 'delete-alice@example.com', displayName: 'Alice' });
  const bob = await registerUser(server.baseUrl, { email: 'delete-bob@example.com', displayName: 'Bob' });
  await registerDummyDevice(server.baseUrl, alice.token);
  await registerDummyDevice(server.baseUrl, bob.token);

  async function send(token: string, recipientUserId: string, ciphertext: string): Promise<string> {
    const response = await api(server.baseUrl, '/api/messages', {
      method: 'POST',
      token,
      body: { recipientUserId, recipientDeviceId: 1, clientMessageId: randomUUID(), ciphertext },
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body.envelope.id as string;
  }

  // İki yönlü mesaj ve makbuz oluştur.
  const aliceToBob = await send(alice.token, bob.user.id, 'YWxpY2UtYjE=');
  await api(server.baseUrl, `/api/messages/${aliceToBob}/delivered`, { method: 'POST', token: bob.token });
  await api(server.baseUrl, `/api/messages/${aliceToBob}/read`, { method: 'POST', token: bob.token });
  const bobToAlice = await send(bob.token, alice.user.id, 'Ym9iLWEtMQ==');
  await api(server.baseUrl, `/api/messages/${bobToAlice}/delivered`, { method: 'POST', token: alice.token });
  await api(server.baseUrl, `/api/messages/${bobToAlice}/read`, { method: 'POST', token: alice.token });

  // Push token'ları (Bob için silme cascade'ini test etmek amacıyla).
  for (const [token, pushToken] of [
    [alice.token, 'ExponentPushToken[delete-alice-1234567890]'],
    [bob.token, VALID_PUSH_TOKEN],
  ] as const) {
    const registered = await api(server.baseUrl, '/api/devices/me/push-token', {
      method: 'POST',
      token,
      body: { token: pushToken, provider: 'expo' },
    });
    assert.equal(registered.status, 200);
  }

  // Bob çevrimiçi; silme sırasında account_deleted olayı almalı.
  const ticket = await api(server.baseUrl, '/api/ws-ticket', { method: 'POST', token: bob.token });
  const ws = new WebSocket(
    `${server.baseUrl.replace(/^http/, 'ws')}/ws?ticket=${encodeURIComponent(ticket.body.ticket)}`,
  );
  t.after(() => ws.close());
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
  const accountDeletedEvent = new Promise<{ type?: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('account_deleted olayı gelmedi')), 5000);
    ws.on('message', (data) => {
      const event = JSON.parse(data.toString()) as { type?: string };
      if (event.type === 'account_deleted') {
        clearTimeout(timer);
        resolve(event);
      }
    });
  });

  const deleted = await api(server.baseUrl, '/api/account/delete', {
    method: 'POST',
    token: bob.token,
    body: { password: 'correct-horse-battery' },
  });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal(deleted.body.ok, true);
  assert.equal((await accountDeletedEvent).type, 'account_deleted');

  // Bob'a ait veriler silinmiş, Alice'inkiler korunmuş olmalı.
  const count = (sql: string, ...params: (string | number)[]): number =>
    Number((server.db.prepare(sql).get(...params) as { c: number }).c);
  assert.equal(count('SELECT COUNT(*) AS c FROM users WHERE id = ?', bob.user.id), 0);
  assert.equal(count('SELECT COUNT(*) AS c FROM users WHERE id = ?', alice.user.id), 1);
  assert.equal(count('SELECT COUNT(*) AS c FROM devices WHERE user_id = ?', bob.user.id), 0);
  assert.equal(count('SELECT COUNT(*) AS c FROM devices WHERE user_id = ?', alice.user.id), 1);
  assert.equal(
    count(
      'SELECT COUNT(*) AS c FROM device_push_tokens WHERE device_row_id IN (SELECT id FROM devices WHERE user_id = ?)',
      bob.user.id,
    ),
    0,
  );
  assert.equal(count('SELECT COUNT(*) AS c FROM device_push_tokens'), 1);
  assert.equal(
    count(
      'SELECT COUNT(*) AS c FROM ec_one_time_prekeys WHERE device_row_id IN (SELECT id FROM devices WHERE user_id = ?)',
      bob.user.id,
    ),
    0,
  );
  assert.equal(
    count(
      'SELECT COUNT(*) AS c FROM kem_one_time_prekeys WHERE device_row_id IN (SELECT id FROM devices WHERE user_id = ?)',
      bob.user.id,
    ),
    0,
  );
  assert.equal(count('SELECT COUNT(*) AS c FROM envelopes'), 0);
  assert.equal(count('SELECT COUNT(*) AS c FROM receipt_events'), 0);
  assert.equal(count('SELECT COUNT(*) AS c FROM refresh_tokens WHERE user_id = ?', bob.user.id), 0);
  assert.equal(count('SELECT COUNT(*) AS c FROM refresh_tokens WHERE user_id = ?', alice.user.id), 1);

  // Bob'un token'ları artık geçersiz; Alice çalışmaya devam eder.
  assert.equal((await api(server.baseUrl, '/api/me', { token: bob.token })).status, 401);
  const refresh = await api(server.baseUrl, '/api/auth/refresh', {
    method: 'POST',
    body: { refreshToken: bob.tokens.refreshToken },
  });
  assert.equal(refresh.status, 401);
  const login = await api(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'delete-bob@example.com', password: 'correct-horse-battery' },
  });
  assert.equal(login.status, 401);

  const aliceMe = await api(server.baseUrl, '/api/me', { token: alice.token });
  assert.equal(aliceMe.status, 200);
  const users = await api(server.baseUrl, '/api/users', { token: alice.token });
  assert.equal(users.status, 200);
  assert.deepEqual(users.body.users, []);
  const pending = await api(server.baseUrl, '/api/messages/pending', { token: alice.token });
  assert.equal(pending.status, 200);
  assert.deepEqual(pending.body.envelopes, []);
});
