# Şifre sıfırlama ve hesap kurtarma

> **Durum:** Sunucu, e-posta sağlayıcı soyutlaması ve web arayüzü tamamlandı; mobilde sıfırlama talebi gönderilebiliyor. Sunucu testleri ve gerçek Chrome E2E'si geçti. SMTP ile gerçek e-posta teslimi bu ortamda test edilmedi; geliştirmede konsol sağlayıcısı kullanıldı. **E-posta doğrulama** ayrıca eklendi (bkz. [`09-eposta-dogrulama.md`](09-eposta-dogrulama.md)); üretimde varsayılan açıktır.

## 1. Akış

1. Kullanıcı giriş ekranında **Şifremi unuttum** bağlantısına tıklar (web) veya mobilde aynı bağlantıyı kullanır.
2. E-posta adresini girer; `POST /api/auth/password/forgot` çağrılır.
3. Sunucu her durumda `{ ok: true }` döner (hesabın kayıtlı olup olmadığını sızdırmaz).
4. Hesap varsa:
   - 32 baytlık rastgele token üretilir; yalnızca SHA-256 karması `auth_tokens` tablosuna yazılır.
   - Tür: `password_reset`, geçerlilik: **30 dakika**, tek kullanım.
   - Aynı kullanıcı için önceki kullanılmamış sıfırlama token'ları iptal edilir.
   - `APP_PUBLIC_URL/?reset=<token>` bağlantısını içeren e-posta gönderilir.
5. Kullanıcı bağlantıyı açar; uygulama `reset` parametresini algılar ve **Yeni şifre belirleyin** ekranını gösterir.
6. Yeni şifre en az 10 karakterdir ve iki kez doğrulanır; `POST /api/auth/password/reset` çağrılır.
7. Sunucu token'ı atomik olarak tüketir, parola karmasını günceller, **tüm refresh token'ları ve kalan auth token'larını iptal eder**.
8. Kullanıcı giriş ekranına döner; başarı mesajı görür. Eski parola artık çalışmaz; eski refresh oturumları yenilenemez.

## 2. API

```http
POST /api/auth/password/forgot
Content-Type: application/json

{ "email": "kullanici@ornek.com" }
→ 200 { "ok": true }     # kayıtlı olsun olmasın aynı yanıt
→ 400 VALIDATION_ERROR
```

```http
POST /api/auth/password/reset
Content-Type: application/json

{ "token": "<e-postadaki token>", "newPassword": "en-az-10-karakter" }
→ 200 { "ok": true }
→ 400 VALIDATION_ERROR | INVALID_RESET_TOKEN
```

- Her iki uç nokta auth hız sınırına tabidir (20 istek/dk/IP).
- Token düz metin olarak veritabanına, e-posta dışında hiçbir yere yazılmaz; yalnızca karması saklanır.
- `INVALID_RESET_TOKEN`: geçersiz, süresi dolmuş, kullanılmış veya yeni taleple iptal edilmiş token.

## 3. E-posta sağlayıcısı

`apps/server/src/email.ts`:

```ts
interface EmailProvider {
  send(message: { to: string; subject: string; text: string; html?: string }): Promise<void>;
}
```

- **`SmtpEmailProvider`** (üretim): `nodemailer` ile SMTP. `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`.
- **`ConsoleEmailProvider`** (geliştirme/test): e-postayı konsola yazar, son 50 mesajı bellekte tutar. Üretimde `SMTP_HOST` zorunludur; bu sağlayıcı üretimde kullanılamaz.
- **Geliştirme e-posta kutusu:** `EMAIL_DEV_OUTBOX=true` ve üretim dışı ortamda `GET /api/dev/emails` son geliştirme e-postalarını döndürür. Yalnızca test/otomasyon içindir; üretimde rota yoktur. Token'lar içerdiği için bu ayar geliştirme dışında açılmamalıdır.

Diğer ortam değişkenleri:

- `APP_PUBLIC_URL`: e-postadaki bağlantının tabanı (varsayılan ilk web origin'i; örn. `https://app.sirdas.example`).
- `EMAIL_FROM`: gönderen adresi (varsayılan `Sırdaş <no-reply@sirdas.local>`; üretimde alan adınıza göre ayarlayın).
- `EMAIL_DEV_OUTBOX`: varsayılan `false`.

E-posta içeriği: konu “Sırdaş şifre sıfırlama”; düz metin + basit HTML; 30 dakikalık bağlantı ve “bu isteği siz yapmadıysanız yok sayın” notu. Kullanıcı adı HTML'e kaçışlanarak yazılır. Parola, parola karması veya başka hesap verisi e-postaya konmaz.

## 4. Arayüz

- **Web:** giriş formunda “Şifremi unuttum” → e-posta formu → genel başarı mesajı. Bağlantı `/?reset=<token>` ile açılır; yeni şifre + tekrar alanları; başarıda URL'deki `reset` parametresi temizlenir ve giriş ekranında başarı mesajı gösterilir. Hatalı/expired token'da hata mesajı gösterilir.
- **Mobil (Expo):** giriş formunda “Şifremi unuttum” → e-posta formu → genel başarı mesajı. E-postadaki bağlantı web uygulamasını açar; sıfırlama web üzerinden tamamlanır. Mobil derin bağlantı (uygulamanın bağlantıyı doğrudan açması) henüz yoktur.

## 5. Güvenlik notları

- **Hesap varlığı sızdırılmaz:** bilinmeyen ve bilinen e-posta aynı yanıtı alır; bilinmeyen adrese e-posta gönderilmez. Yanıt süresi farkı (zamanlama) tamamen kapatılmamıştır.
- **Token güvenliği:** 256 bit rastgelelik, yalnızca hash saklama, 30 dk expiry, tek kullanım, yeni taleple eski token iptali, transaction içinde tüketim.
- **Oturum iptali:** sıfırlama tüm refresh token'larını iptal eder. Erişim token'ları JWT olduğu için **15 dakikaya kadar** geçerli kalabilir; açık WebSocket oturumları da bu süre içinde devam edebilir. Üretimde session version / token aile takibi ile anında iptal önerilir.
- **Parola politikası:** en az 10 karakter; sıfırlama formu yeni parolayı iki kez ister. Sızmış parola kontrolü / parola güç ölçer henüz yoktur.
- **E-posta bombardımanı:** IP başına hız sınırı vardır; aynı e-posta adresi için ayrı bir gönderim kotası henüz yoktur. Üretimde alıcı başına da sınırlama eklenmelidir.
- **E-posta teslimi:** SPF/DKIM/DMARC yapılandırması, gönderen alan adı, bounce/şikâyet yönetimi yayın öncesi yapılmalıdır. SMTP sağlayıcısı veri işleyen olarak KVKK kapsamındadır.
- **E-posta doğrulama:** ayrıca eklendi; üretimde varsayılan olarak zorunludur ve doğrulanmamış hesapların girişini engeller. Geliştirmede varsayılan kapalıdır. Ayrıntı: [`09-eposta-dogrulama.md`](09-eposta-dogrulama.md).
- **Geliştirme kutusu:** `GET /api/dev/emails` token'ları açığa çıkarır; yalnızca `EMAIL_DEV_OUTBOX=true` ve üretim dışı iken vardır. Üretim yapılandırmasında kapalıdır.

## 6. Testler

`apps/server/test/password-reset.test.ts`:

1. Bilinmeyen e-posta → aynı `{ ok: true }` yanıtı, e-posta gönderilmez; bilinen e-posta → e-posta gönderilir; bağlantı/token çıkarılır; HTML kaçışı; parola/karma e-postada yok.
2. Süresi dolmuş token reddedilir; yeni talep eski token'ı iptal eder; zayıf parola reddedilir; geçerli token ile parola güncellenir; token tekrar kullanılamaz; eski parola 401; yeni parola 200; sıfırlama öncesi tüm refresh token'ları 401.

`e2e/password-reset-test.mjs` (gerçek Chrome, web):

- “Şifremi unuttum” → e-posta → `GET /api/dev/emails`'ten bağlantı → yeni şifre → giriş ekranı.
- Eski parola ve eski refresh token 401; yeni parola ile giriş 200; konsol hatası yok.
- Ekran görüntüleri: [`screenshots/11-sifre-sifirlama-talebi.png`](screenshots/11-sifre-sifirlama-talebi.png), [`screenshots/12-yeni-sifre.png`](screenshots/12-yeni-sifre.png). Kanıt: [`password-reset-e2e-evidence.json`](password-reset-e2e-evidence.json).

## 7. Kalan işler

- [x] **E-posta doğrulama** (24 saatlik tek kullanımlık bağlantı; doğrulanmamış hesaplar giriş yapamaz; üretimde varsayılan açık).
- [ ] Erişim token'ı/WebSocket'lerin şifre değişiminde anında iptali (session version, token aile takibi, cihaz oturum listesi).
- [ ] Alıcı e-posta başına gönderim kotası; CAPTCHA/risk sinyali; IP + hesap hız sınırı.
- [ ] E-posta gönderimini arka plan kuyruğuna alma (şu an istek içinde bekler; SMTP yavaşsa yanıt gecikir).
- [ ] SMTP teslim edilebilirliği: SPF/DKIM/DMARC, gönderen alan adı, bounce/şikâyet yönetimi; sağlayıcı sözleşmesi.
- [ ] Mobil derin bağlantı / universal link ile sıfırlamanın uygulamada tamamlanması.
- [ ] Parola güç ölçer, sızmış parola kontrolü, 2FA/TOTP, oturum yönetimi.
- [ ] Gerçek SMTP ile entegrasyon testi (bu ortamda yapılmadı).
