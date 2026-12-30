import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { api, registerDummyDevice, registerUser, startTestServer } from './helpers.js';

test('hesap verisi dışa aktarımı parola ister; kişisel verileri içerir, sırları ve başka kullanıcıları içermez', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const alice = await registerUser(server.baseUrl, { email: 'export-alice@example.com', displayName: 'Alice' });
  const bob = await registerUser(server.baseUrl, { email: 'export-bob@example.com', displayName: 'Bob' });
  const carol = await registerUser(server.baseUrl, { email: 'export-carol@example.com', displayName: 'Carol' });
  await registerDummyDevice(server.baseUrl, alice.token);
  await registerDummyDevice(server.baseUrl, bob.token);
  await registerDummyDevice(server.baseUrl, carol.token);

  // Alice bir ek yükler ve Bob'a ekli bir mesaj gönderir; Bob teslim/okundu bildirir.
  const ciphertext = new Uint8Array(randomBytes(512));
  const upload = await fetch(`${server.baseUrl}/api/attachments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/octet-stream' },
    body: ciphertext as never,
  });
  assert.equal(upload.status, 201);
  const attachmentId = ((await upload.json()) as { attachment: { id: string } }).attachment.id;
  const clientMessageId = randomUUID();
  const sent = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: alice.token,
    body: {
      recipientUserId: bob.user.id,
      recipientDeviceId: 1,
      clientMessageId,
      ciphertext: 'opak-zarf-that-must-not-be-exported',
      attachmentId,
    },
  });
  assert.equal(sent.status, 201);
  const envelopeId = sent.body.envelope.id as string;
  assert.equal(
    (
      await api(server.baseUrl, `/api/messages/${envelopeId}/delivered`, {
        method: 'POST',
        token: bob.token,
      })
    ).status,
    200,
  );
  assert.equal(
    (await api(server.baseUrl, `/api/messages/${envelopeId}/read`, { method: 'POST', token: bob.token })).status,
    200,
  );

  const unauthenticated = await api(server.baseUrl, '/api/account/export', {
    method: 'POST',
    body: { password: 'correct-horse-battery' },
  });
  assert.equal(unauthenticated.status, 401);

  const wrongPassword = await api(server.baseUrl, '/api/account/export', {
    method: 'POST',
    token: alice.token,
    body: { password: 'yanlis-parola-123' },
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.body.error, 'INVALID_PASSWORD');
  assert.equal(wrongPassword.body.export, undefined, 'yanlış parolada veri dönmemeli');

  const exported = await api(server.baseUrl, '/api/account/export', {
    method: 'POST',
    token: alice.token,
    body: { password: 'correct-horse-battery' },
  });
  assert.equal(exported.status, 200, JSON.stringify(exported.body));
  const data = exported.body.export;
  assert.equal(data.formatVersion, 1);
  assert.ok(Date.parse(data.exportedAt) > 0);
  assert.equal(data.profile.email, 'export-alice@example.com');
  assert.equal(data.profile.displayName, 'Alice');
  assert.equal(data.profile.emailVerified, true);
  assert.equal(data.profile.id, alice.user.id);
  assert.ok(Array.isArray(data.notes) && data.notes.length >= 3);
  assert.ok(data.devices.length >= 1, 'cihaz kayıtları dışa aktarılmalı');
  assert.equal(data.devices[0].deviceId, 1);
  assert.ok(!('passwordHash' in data.profile), 'parola karması dışa aktarılmamalı');

  const envelope = data.envelopeMetadata.find((item: { id: string }) => item.id === envelopeId);
  assert.ok(envelope, 'gönderilen zarf metadata\'sı dışa aktarılmalı');
  assert.equal(envelope.direction, 'out');
  assert.equal(envelope.clientMessageId, clientMessageId);
  assert.ok(envelope.deliveredAt && envelope.readAt, 'teslim/okundu zamanları görünmeli');
  assert.ok(!('ciphertext' in envelope), 'şifreli metin dışa aktarılmamalı');
  assert.ok(
    data.receiptEvents.some(
      (event: { clientMessageId: string; status: string }) =>
        event.clientMessageId === clientMessageId && event.status === 'delivered',
    ),
  );
  assert.ok(
    data.receiptEvents.some(
      (event: { clientMessageId: string; status: string }) =>
        event.clientMessageId === clientMessageId && event.status === 'read',
    ),
  );

  const attachment = data.attachments.find((item: { id: string }) => item.id === attachmentId);
  assert.ok(attachment, 'sahip olunan ek metadata\'sı dışa aktarılmalı');
  assert.equal(attachment.sizeBytes, ciphertext.length);
  assert.ok(
    attachment.grants.some((grant: { recipientUserId: string }) => grant.recipientUserId === bob.user.id),
    'alıcı indirme yetkisi görünmeli',
  );
  assert.ok(
    data.attachmentGrants.some(
      (grant: { attachmentId: string; recipientUserId: string }) =>
        grant.attachmentId === attachmentId && grant.recipientUserId === bob.user.id,
    ),
  );
  assert.ok(data.sessions.length >= 1, 'oturum üst verisi dışa aktarılmalı');
  assert.ok(
    data.sessions.every(
      (session: { deviceId: number | null }) =>
        session.deviceId === null || typeof session.deviceId === 'number',
    ),
  );

  // Dışa aktarımda parola karması, token karması, ham yenileme anahtarı veya zarf şifreli metni olmamalı.
  const serialized = JSON.stringify(data);
  for (const forbidden of [
    'scrypt$',
    'passwordHash',
    'tokenHash',
    'token_hash',
    'refreshToken',
    'opak-zarf-that-must-not-be-exported',
    alice.tokens.accessToken,
    alice.tokens.refreshToken,
  ]) {
    assert.ok(!serialized.includes(forbidden), `dışa aktarımda sır bulunmamalı: ${forbidden}`);
  }

  // Başka kullanıcının dışa aktarımı Alice'in verilerini/sırlarını içermez.
  const carolExported = await api(server.baseUrl, '/api/account/export', {
    method: 'POST',
    token: carol.token,
    body: { password: 'correct-horse-battery' },
  });
  assert.equal(carolExported.status, 200);
  assert.equal(carolExported.body.export.profile.email, 'export-carol@example.com');
  assert.equal(carolExported.body.export.envelopeMetadata.length, 0);
  assert.equal(carolExported.body.export.attachments.length, 0);
  assert.equal(carolExported.body.export.attachmentGrants.length, 0);
  assert.ok(!JSON.stringify(carolExported.body.export).includes('export-alice@example.com'));

  // Bob'un dışa aktarımında Alice'in profili/ek sahipliği yok; yalnızca kendisine verilen yetki görünür.
  const bobExported = await api(server.baseUrl, '/api/account/export', {
    method: 'POST',
    token: bob.token,
    body: { password: 'correct-horse-battery' },
  });
  assert.equal(bobExported.status, 200);
  assert.equal(bobExported.body.export.profile.email, 'export-bob@example.com');
  assert.equal(bobExported.body.export.attachments.length, 0);
  assert.ok(
    bobExported.body.export.attachmentGrants.some(
      (grant: { attachmentId: string }) => grant.attachmentId === attachmentId,
    ),
  );
  assert.ok(
    !JSON.stringify(bobExported.body.export).includes('opak-zarf-that-must-not-be-exported'),
  );

  const malformed = await api(server.baseUrl, '/api/account/export', {
    method: 'POST',
    token: alice.token,
    body: {},
  });
  assert.equal(malformed.status, 400);
});
