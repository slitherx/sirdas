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

function extractVerifyToken(message: EmailMessage): string {
  const match = /\?verify=([A-Za-z0-9_-]+)/.exec(message.text);
  assert.ok(match?.[1], 'e-postada doğrulama bağlantısı/token bulunmalı');
  return match[1];
}

const PASSWORD = 'correct-horse-battery';

function register(baseUrl: string, email: string, displayName = 'Deniz') {
  return api(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { email, password: PASSWORD, displayName },
  });
}

function login(baseUrl: string, email: string) {
  return api(baseUrl, '/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
}

function verify(baseUrl: string, token: string) {
  return api(baseUrl, '/api/auth/verify-email', { method: 'POST', body: { token } });
}

test('doğrulama zorunluyken kayıt oturum açmaz; bağlantı, giriş ve tek kullanım kuralları uygulanır', async (t) => {
  const emailProvider = new FakeEmailProvider();
  const server = await startTestServer({
    emailProvider,
    env: { REQUIRE_EMAIL_VERIFICATION: 'true', APP_PUBLIC_URL: 'https://sirdas.example' },
  });
  t.after(async () => server.close());
  const email = 'verify-flow@example.com';

  // 1) Kayıt token vermez; kullanıcı doğrulanmamıştır ve e-posta gönderilir.
  const registered = await register(server.baseUrl, email, 'Deniz <b>');
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  assert.equal(registered.body.tokens, null);
  assert.equal(registered.body.verificationRequired, true);
  assert.equal(registered.body.user.emailVerified, false);
  assert.equal(emailProvider.messages.length, 1);
  const message = emailProvider.messages[0]!;
  assert.equal(message.to, email);
  assert.match(message.subject, /e-posta doğrulama/i);
  assert.ok(message.text.includes('24 saat'));
  assert.ok(message.text.includes('https://sirdas.example/?verify='));
  assert.ok(message.html?.includes('?verify='));
  assert.ok(!message.text.includes(PASSWORD), 'e-posta parolayı içermemeli');
  // Görünen ad HTML'e kaçışsız basılmamalı.
  assert.ok(!message.html?.includes('<b>'));
  assert.ok(message.html?.includes('&lt;b&gt;'));
  const token = extractVerifyToken(message);
  assert.ok(token.length >= 32);

  // 2) Doğrulanmamış kullanıcı giriş yapamaz; parola yine de doğrulanır.
  const blocked = await login(server.baseUrl, email);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error, 'EMAIL_NOT_VERIFIED');
  const wrongPassword = await api(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email, password: 'yanlis-parola-123' },
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.body.error, 'INVALID_CREDENTIALS');

  // 3) Geçersiz token reddedilir.
  const invalid = await verify(server.baseUrl, 'a'.repeat(43));
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error, 'INVALID_VERIFICATION_TOKEN');

  // 4) Geçerli token doğrular, token'ı tüketir ve oturum açar.
  const verified = await verify(server.baseUrl, token);
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.equal(verified.body.user.emailVerified, true);
  assert.equal(verified.body.user.email, email);
  assert.equal(typeof verified.body.tokens.accessToken, 'string');
  assert.equal(typeof verified.body.tokens.refreshToken, 'string');

  // 5) Token tek kullanımlıktır.
  const reuse = await verify(server.baseUrl, token);
  assert.equal(reuse.status, 400);
  assert.equal(reuse.body.error, 'INVALID_VERIFICATION_TOKEN');

  // 6) Doğrulama sonrası giriş ve /api/me çalışır.
  const loggedIn = await login(server.baseUrl, email);
  assert.equal(loggedIn.status, 200);
  assert.equal(loggedIn.body.user.emailVerified, true);
  const me = await api(server.baseUrl, '/api/me', { token: loggedIn.body.tokens.accessToken });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.emailVerified, true);
  const meWithVerifyToken = await api(server.baseUrl, '/api/me', {
    token: verified.body.tokens.accessToken,
  });
  assert.equal(meWithVerifyToken.status, 200);
});

test('süresi dolmuş doğrulama bağlantısı reddedilir; yeniden gönderme eski bağlantıyı iptal eder', async (t) => {
  const emailProvider = new FakeEmailProvider();
  const server = await startTestServer({
    emailProvider,
    env: { REQUIRE_EMAIL_VERIFICATION: 'true' },
  });
  t.after(async () => server.close());
  const email = 'verify-resend@example.com';
  const registered = await register(server.baseUrl, email);
  assert.equal(registered.status, 201);
  assert.equal(emailProvider.messages.length, 1);
  const firstToken = extractVerifyToken(emailProvider.messages[0]!);

  // 1) Süresi dolmuş token reddedilir.
  server.db
    .prepare('UPDATE auth_tokens SET expires_at = ? WHERE user_id = ? AND kind = ?')
    .run(Date.now() - 1000, registered.body.user.id, 'email_verify');
  const expired = await verify(server.baseUrl, firstToken);
  assert.equal(expired.status, 400);
  assert.equal(expired.body.error, 'INVALID_VERIFICATION_TOKEN');

  // 2) Yeniden gönderim yeni bağlantı üretir ve eskisini iptal eder.
  const resend = await api(server.baseUrl, '/api/auth/verify-email/resend', {
    method: 'POST',
    body: { email },
  });
  assert.equal(resend.status, 200);
  assert.deepEqual(resend.body, { ok: true });
  assert.equal(emailProvider.messages.length, 2);
  const secondToken = extractVerifyToken(emailProvider.messages[1]!);
  assert.notEqual(secondToken, firstToken);
  const superseded = await verify(server.baseUrl, firstToken);
  assert.equal(superseded.status, 400);
  assert.equal(superseded.body.error, 'INVALID_VERIFICATION_TOKEN');

  // 3) Yeni bağlantı ile doğrulama tamamlanır.
  const verified = await verify(server.baseUrl, secondToken);
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.equal(verified.body.user.emailVerified, true);

  // 4) Zaten doğrulanmış hesap için yeniden gönderim e-posta üretmez, genel yanıt döner.
  const resendVerified = await api(server.baseUrl, '/api/auth/verify-email/resend', {
    method: 'POST',
    body: { email },
  });
  assert.equal(resendVerified.status, 200);
  assert.deepEqual(resendVerified.body, { ok: true });
  assert.equal(emailProvider.messages.length, 2);

  // 5) Bilinmeyen e-posta için de aynı genel yanıt; e-posta gönderilmez.
  const resendUnknown = await api(server.baseUrl, '/api/auth/verify-email/resend', {
    method: 'POST',
    body: { email: 'verify-unknown@example.com' },
  });
  assert.equal(resendUnknown.status, 200);
  assert.deepEqual(resendUnknown.body, { ok: true });
  assert.equal(emailProvider.messages.length, 2);

  // 6) Biçimi bozuk e-posta doğrulanır.
  const resendMalformed = await api(server.baseUrl, '/api/auth/verify-email/resend', {
    method: 'POST',
    body: { email: 'gecersiz' },
  });
  assert.equal(resendMalformed.status, 400);
});

test('doğrulama zorunlu değilken kayıt doğrudan oturum açar ve e-posta göndermez', async (t) => {
  const emailProvider = new FakeEmailProvider();
  const server = await startTestServer({ emailProvider });
  t.after(async () => server.close());
  const alice = await registerUser(server.baseUrl, {
    email: 'verify-default@example.com',
    displayName: 'Alice',
  });
  assert.equal(alice.user.emailVerified, true);
  assert.equal(typeof alice.tokens.accessToken, 'string');
  assert.equal(emailProvider.messages.length, 0);
  const me = await api(server.baseUrl, '/api/me', { token: alice.token });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.emailVerified, true);
});
