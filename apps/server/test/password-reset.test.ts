import assert from 'node:assert/strict';
import test from 'node:test';
import type { EmailMessage, EmailProvider } from '../src/email.js';
import { api, registerUser, startTestServer } from './helpers.js';

class FakeEmailProvider implements EmailProvider {
  readonly messages: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.messages.push(message);
  }
}

function extractResetToken(message: EmailMessage): string {
  const match = /\?reset=([A-Za-z0-9_-]+)/.exec(message.text);
  assert.ok(match?.[1], 'e-postada sıfırlama bağlantısı/token bulunmalı');
  return match[1];
}

test('şifre sıfırlama isteği e-posta varlığını sızdırmaz ve bağlantı gönderir', async (t) => {
  const emailProvider = new FakeEmailProvider();
  const server = await startTestServer({ emailProvider });
  t.after(async () => server.close());
  const bob = await registerUser(server.baseUrl, { email: 'reset-bob@example.com', displayName: 'Bob <script>' });

  const unknown = await api(server.baseUrl, '/api/auth/password/forgot', {
    method: 'POST',
    body: { email: 'reset-unknown@example.com' },
  });
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.body, { ok: true });
  assert.equal(emailProvider.messages.length, 0);

  const known = await api(server.baseUrl, '/api/auth/password/forgot', {
    method: 'POST',
    body: { email: 'reset-bob@example.com' },
  });
  assert.equal(known.status, 200);
  assert.deepEqual(known.body, { ok: true }, 'yanıt e-postanın kayıtlı olup olmadığını sızdırmamalı');
  assert.equal(emailProvider.messages.length, 1);
  const message = emailProvider.messages[0]!;
  assert.equal(message.to, bob.user.email);
  assert.match(message.subject, /şifre sıfırlama/i);
  assert.ok(message.text.includes('30 dakika'));
  const token = extractResetToken(message);
  assert.ok(token.length >= 32);
  assert.ok(!message.text.includes('correct-horse-battery'), 'e-posta parolayı içermemeli');
  assert.ok(!message.text.includes('scrypt'), 'e-posta parola karmasını içermemeli');
  assert.ok(message.html?.includes('?reset='), 'HTML gövdede bağlantı olmalı');
  // Kullanıcı adı HTML'e kaçışsız basılmamalı.
  assert.ok(!message.html?.includes('<script>'));
  assert.ok(message.html?.includes('&lt;script&gt;'));

  const malformed = await api(server.baseUrl, '/api/auth/password/forgot', {
    method: 'POST',
    body: { email: 'gecersiz' },
  });
  assert.equal(malformed.status, 400);
});

test('şifre sıfırlama token\'ı süreli/tek kullanımlıktır; parola ve oturumlar yenilenir', async (t) => {
  const emailProvider = new FakeEmailProvider();
  const server = await startTestServer({ emailProvider });
  t.after(async () => server.close());
  const bob = await registerUser(server.baseUrl, { email: 'reset-flow@example.com', displayName: 'Bob' });

  // Kayıttan gelen refresh token'ına ek olarak ikinci bir oturum aç.
  const login = await api(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'reset-flow@example.com', password: 'correct-horse-battery' },
  });
  assert.equal(login.status, 200);
  const secondRefresh = login.body.tokens.refreshToken as string;

  async function requestReset(): Promise<string> {
    const response = await api(server.baseUrl, '/api/auth/password/forgot', {
      method: 'POST',
      body: { email: 'reset-flow@example.com' },
    });
    assert.equal(response.status, 200);
    return extractResetToken(emailProvider.messages.at(-1)!);
  }

  async function reset(token: string, newPassword: string) {
    return api(server.baseUrl, '/api/auth/password/reset', {
      method: 'POST',
      body: { token, newPassword },
    });
  }

  // 1) Süresi dolmuş token reddedilir.
  const expiredToken = await requestReset();
  server.db.prepare('UPDATE auth_tokens SET expires_at = ? WHERE user_id = ?').run(Date.now() - 1000, bob.user.id);
  const expired = await reset(expiredToken, 'yeni-parola-12345');
  assert.equal(expired.status, 400);
  assert.equal(expired.body.error, 'INVALID_RESET_TOKEN');

  // 2) Yeni talep, önceki kullanılmamış token'ı iptal eder.
  const firstToken = await requestReset();
  const secondToken = await requestReset();
  const superseded = await reset(firstToken, 'yeni-parola-12345');
  assert.equal(superseded.status, 400);
  assert.equal(superseded.body.error, 'INVALID_RESET_TOKEN');

  // 3) Zayıf yeni parola reddedilir; token hâlâ geçerli kalır.
  const weak = await reset(secondToken, 'kisa');
  assert.equal(weak.status, 400);

  // 4) Geçerli token ile sıfırlama.
  const newPassword = 'yeni-parola-12345';
  const success = await reset(secondToken, newPassword);
  assert.equal(success.status, 200, JSON.stringify(success.body));
  assert.equal(success.body.ok, true);

  // 5) Token tek kullanımlıktır.
  const reuse = await reset(secondToken, 'baskabir-parola-123');
  assert.equal(reuse.status, 400);
  assert.equal(reuse.body.error, 'INVALID_RESET_TOKEN');

  // 6) Eski parola çalışmaz; yeni parola çalışır.
  const oldLogin = await api(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'reset-flow@example.com', password: 'correct-horse-battery' },
  });
  assert.equal(oldLogin.status, 401);
  const newLogin = await api(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'reset-flow@example.com', password: newPassword },
  });
  assert.equal(newLogin.status, 200);
  assert.equal(newLogin.body.user.id, bob.user.id);

  // 7) Sıfırlama öncesi tüm refresh oturumları iptal edilmiştir.
  for (const refreshToken of [bob.tokens.refreshToken, secondRefresh]) {
    const refresh = await api(server.baseUrl, '/api/auth/refresh', {
      method: 'POST',
      body: { refreshToken },
    });
    assert.equal(refresh.status, 401, 'eski refresh token kullanılamamalı');
  }
});
