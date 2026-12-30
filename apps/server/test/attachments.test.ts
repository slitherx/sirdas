import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { api, registerDummyDevice, registerUser, startTestServer } from './helpers.js';

async function uploadBinary(
  baseUrl: string,
  token: string | null,
  data: Uint8Array,
  contentType = 'application/octet-stream',
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { 'Content-Type': contentType };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${baseUrl}/api/attachments`, {
    method: 'POST',
    headers,
    body: data as never,
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, body };
}

async function downloadBinary(
  baseUrl: string,
  token: string,
  attachmentId: string,
): Promise<{ status: number; bytes: Uint8Array; sha256: string | null }> {
  const response = await fetch(`${baseUrl}/api/attachments/${attachmentId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { status: response.status, bytes, sha256: response.headers.get('x-content-sha256') };
}

test('şifreli ek yükleme, sahiplik ve mesajla indirme yetkisi', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const alice = await registerUser(server.baseUrl, { email: 'attach-alice@example.com', displayName: 'Alice' });
  const bob = await registerUser(server.baseUrl, { email: 'attach-bob@example.com', displayName: 'Bob' });
  const carol = await registerUser(server.baseUrl, { email: 'attach-carol@example.com', displayName: 'Carol' });
  await registerDummyDevice(server.baseUrl, alice.token);
  await registerDummyDevice(server.baseUrl, bob.token);
  await registerDummyDevice(server.baseUrl, carol.token);

  // İstemcinin ürettiği opak şifreli blob (burada rastgele baytlar).
  const ciphertext = new Uint8Array(randomBytes(2048));
  const expectedSha = createHash('sha256').update(ciphertext).digest('hex');

  const unauthenticated = await uploadBinary(server.baseUrl, null, ciphertext);
  assert.equal(unauthenticated.status, 401);

  const uploaded = await uploadBinary(server.baseUrl, alice.token, ciphertext);
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
  const attachmentId = uploaded.body.attachment.id as string;
  assert.ok(randomUUID() && /^[0-9a-f-]{36}$/i.test(attachmentId));
  assert.equal(uploaded.body.attachment.sizeBytes, ciphertext.length);
  assert.equal(uploaded.body.attachment.sha256, expectedSha);
  assert.ok(Date.parse(uploaded.body.attachment.createdAt) > 0);

  // Sunucu blob'u değiştirmeden saklar; içeriği çözemez (istemci zaten şifrelemişti).
  const stored = server.db.prepare('SELECT ciphertext, ciphertext_sha256 FROM attachments WHERE id = ?').get(attachmentId) as {
    ciphertext: Uint8Array;
    ciphertext_sha256: string;
  };
  assert.deepEqual(new Uint8Array(stored.ciphertext), ciphertext);
  assert.equal(stored.ciphertext_sha256, expectedSha);

  const aliceDownload = await downloadBinary(server.baseUrl, alice.token, attachmentId);
  assert.equal(aliceDownload.status, 200);
  assert.deepEqual(aliceDownload.bytes, ciphertext);
  assert.equal(aliceDownload.sha256, expectedSha);

  // Mesaj gönderilmeden önce başka kullanıcılar eki indiremez (varlık sızdırılmaz).
  const bobBefore = await downloadBinary(server.baseUrl, bob.token, attachmentId);
  assert.equal(bobBefore.status, 404);
  const carolBefore = await downloadBinary(server.baseUrl, carol.token, attachmentId);
  assert.equal(carolBefore.status, 404);

  // Başkasının eki kendi mesajında kullanılamaz.
  const stolen = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: bob.token,
    body: {
      recipientUserId: carol.user.id,
      recipientDeviceId: 1,
      clientMessageId: randomUUID(),
      ciphertext: 'opak-zarf',
      attachmentId,
    },
  });
  assert.equal(stolen.status, 403);
  assert.equal(stolen.body.error, 'ATTACHMENT_NOT_OWNED');

  // Alice eki Bob'a gönderir: Bob (tüm cihazları) indirebilir, Carol indiremez.
  const sent = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: alice.token,
    body: {
      recipientUserId: bob.user.id,
      recipientDeviceId: 1,
      clientMessageId: randomUUID(),
      ciphertext: 'opak-zarf-ekli',
      attachmentId,
    },
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const bobAfter = await downloadBinary(server.baseUrl, bob.token, attachmentId);
  assert.equal(bobAfter.status, 200);
  assert.deepEqual(bobAfter.bytes, ciphertext);
  const carolAfter = await downloadBinary(server.baseUrl, carol.token, attachmentId);
  assert.equal(carolAfter.status, 404);

  // Aynı ek ikinci bir mesajda yeniden kullanılabilir (ör. başka alıcıya).
  const reused = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: alice.token,
    body: {
      recipientUserId: carol.user.id,
      recipientDeviceId: 1,
      clientMessageId: randomUUID(),
      ciphertext: 'opak-zarf-ekli-2',
      attachmentId,
    },
  });
  assert.equal(reused.status, 201);
  assert.equal((await downloadBinary(server.baseUrl, carol.token, attachmentId)).status, 200);

  // Biçim ve bulunamama kontrolleri.
  const empty = await uploadBinary(server.baseUrl, alice.token, new Uint8Array());
  assert.equal(empty.status, 400);
  const wrongType = await uploadBinary(server.baseUrl, alice.token, ciphertext, 'application/json');
  assert.equal(wrongType.status, 400);
  const unknownDownload = await downloadBinary(server.baseUrl, alice.token, randomUUID());
  assert.equal(unknownDownload.status, 404);
  const unknownAttachment = await api(server.baseUrl, '/api/messages', {
    method: 'POST',
    token: alice.token,
    body: {
      recipientUserId: bob.user.id,
      recipientDeviceId: 1,
      clientMessageId: randomUUID(),
      ciphertext: 'opak-zarf-ekli-3',
      attachmentId: randomUUID(),
    },
  });
  assert.equal(unknownAttachment.status, 404);
  assert.equal(unknownAttachment.body.error, 'ATTACHMENT_NOT_FOUND');

  // Hesap silinince sahip olduğu ekler ve indirme yetkileri de silinir.
  const deleted = await api(server.baseUrl, '/api/account/delete', {
    method: 'POST',
    token: alice.token,
    body: { password: 'correct-horse-battery' },
  });
  assert.equal(deleted.status, 200);
  assert.equal((await downloadBinary(server.baseUrl, bob.token, attachmentId)).status, 404);
  assert.equal((await downloadBinary(server.baseUrl, carol.token, attachmentId)).status, 404);
  assert.equal(
    (server.db.prepare('SELECT COUNT(*) AS c FROM attachments WHERE id = ?').get(attachmentId) as { c: number }).c,
    0,
  );
});

test('süresi dolan ekler temizlik göreviyle silinir', async (t) => {
  const server = await startTestServer();
  t.after(async () => server.close());
  const alice = await registerUser(server.baseUrl, { email: 'attach-cleanup@example.com', displayName: 'Alice' });
  const oldId = randomUUID();
  server.store.createAttachment({
    id: oldId,
    ownerUserId: alice.user.id,
    ciphertext: new Uint8Array(randomBytes(64)),
    sha256: createHash('sha256').update('x').digest('hex'),
  });
  server.db
    .prepare('UPDATE attachments SET created_at = ? WHERE id = ?')
    .run(new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString(), oldId);

  const result = server.store.cleanupExpired(30, 30);
  assert.ok(result.attachments >= 1, 'eski ek temizlenmeli');
  assert.equal(
    (server.db.prepare('SELECT COUNT(*) AS c FROM attachments WHERE id = ?').get(oldId) as { c: number }).c,
    0,
  );
  const download = await downloadBinary(server.baseUrl, alice.token, oldId);
  assert.equal(download.status, 404);
});
