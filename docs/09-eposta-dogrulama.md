# E-posta doğrulama

> **Durum:** Sunucu uç noktaları, doğrulama e-postası, web'de otomatik bağlantı işleme ve mobilde doğrulama paneli eklendi. **23/23 test** ve gerçek Chrome E2E'si geçti. Geliştirmede doğrulama varsayılan olarak **kapalıdır** (mevcut akışlar ve testler etkilenmez); üretimde **varsayılan olarak açıktır**. Gerçek SMTP teslimi ve tıklama izleme bu ortamda test edilmedi.

## 1. Neden gerekli?

Şifre sıfırlama ve hesap güvenliği e-posta adresinin sahipliğine dayanır. Doğrulama olmadan bir kişi başkasının e-posta adresiyle kaydolabilir; adres sahibi ise sıfırlama bağlantısıyla hesabı ele geçirebilir veya tam tersi, saldırgan yazım hatalı/yabancı bir adresle hesap açıp parola sıfırlama akışını kendi adresine yönlendirebilir. E-posta doğrulama bu riski kapatır ve mağaza/uyum incelemelerinde hesap sahipliği kanıtı olarak beklenir.

## 2. Yapılandırma

| Değişken | Geliştirme/test | Üretim |
|---|---|---|
| `REQUIRE_EMAIL_VERIFICATION` | Varsayılan `false`; `true` ile açılır | Varsayılan `true`; `false` açık bir tercihtir |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASSWORD` | Boşsa konsol sağlayıcısı | `SMTP_HOST` zorunlu |
| `EMAIL_FROM` | Varsayılan `Sırdaş <no-reply@sirdas.local>` | Kurumsal gönderici adresi önerilir |
| `APP_PUBLIC_URL` | Örn. `http://127.0.0.1:4173` | Uygulamanın herkese açık web adresi; doğrulama bağlantısı buradan üretilir |
| `EMAIL_DEV_OUTBOX` | `true` ise `GET /api/dev/emails` son geliştirme e-postalarını döndürür | Rota hiç kaydedilmez |

Doğrulama zorunluluğu **kayıt anında** okunur ve uygulanır. Açıkken doğrulanmamış kullanıcı giriş yapamaz, token yenileyemez ve `requireUser` gerektiren uç noktalara erişemez.

## 3. Akış

1. **Kayıt** — `POST /api/auth/register` e-posta/parola/görünen adı doğrular. E-posta zaten kayıtlıysa 409 `EMAIL_TAKEN`.
2. **Doğrulama zorunluysa:**
   - Kullanıcı `email_verified_at = NULL` ile oluşturulur.
   - 32 baytlık rastgele token üretilir; veritabanına yalnızca SHA-256 karması `auth_tokens` tablosuna `kind = 'email_verify'` ve **24 saat** geçerlilikle yazılır. Aynı kullanıcının önceki kullanılmamış doğrulama token'ları iptal edilir.
   - `APP_PUBLIC_URL/?verify=<token>` bağlantılı e-posta gönderilir (konu: “Sırdaş e-posta doğrulama”).
   - Yanıt `201 { user, tokens: null, verificationRequired: true }` olur; **oturum açılmaz**.
3. **Doğrulama zorunlu değilse:** Kullanıcı doğrulanmış işaretlenir, e-posta gönderilmez ve kayıt doğrudan `{ user, tokens }` döner (geriye dönük uyumlu davranış).
4. **Giriş** — parola doğrudur ama hesap doğrulanmamışsa `403 { error: 'EMAIL_NOT_VERIFIED', message }` döner. Parola yanlışsa eskisi gibi 401 `INVALID_CREDENTIALS` döner; böylece doğrulanmamış hesap varlığı yalnızca doğru parolayla öğrenilebilir.
5. **Bağlantı** — web uygulaması `?verify=<token>` parametresini algılar, token'ı `POST /api/auth/verify-email` ile gönderir. Başarıda token tüketilir, `email_verified_at` doldurulur, oturum token'ları döner, parametre URL'den temizlenir ve uygulama açılır. Hata durumunda giriş ekranına hata mesajıyla dönülür.
6. **Yeniden gönderme** — `POST /api/auth/verify-email/resend` her durumda `{ ok: true }` döner. Kullanıcı var ve doğrulanmamışsa yeni token üretilip e-posta gönderilir; bilinmeyen veya zaten doğrulanmış adres için e-posta gönderilmez. Hesap varlığı sızdırılmaz.
7. **Mobil** — kayıt/giriş yanıtı doğrulama gerektiriyorsa doğrulama paneli gösterilir; kullanıcı e-postasını görür ve yeniden gönderim isteyebilir. Bağlantıyı web tarayıcıda açarak doğrular. Mobil derin bağlantı henüz yoktur.

## 4. Token güvenliği

- Token 256 bit rastgeledir (`randomBytes(32).toString('base64url')`); düz token yalnızca e-postada bulunur, sunucuda saklanmaz.
- Saklama yalnızca SHA-256 karmasıdır; veritabanı sızıntısında bağlantı yeniden üretilemez.
- **Tek kullanım:** doğrulama token'ı tek transaction'da `used_at` damgalanır; paralel iki istekten yalnızca biri başarılı olur.
- **Süre:** 24 saat. Süresi dolmuş token 400 `INVALID_VERIFICATION_TOKEN` döner.
- **Yeni talep eskisini iptal eder:** yeniden gönderim önceki kullanılmamış bağlantıyı geçersiz kılar.
- **E-posta içeriği:** bağlantı, görünen ad ve süre bilgisi dışında veri içermez; parola/karma asla yazılmaz. Görünen ad HTML gövdesinde kaçışlanır.
- **Yanıtlar:** yalnızca kayıt 409 ile e-posta varlığını (zaten giriş/şifre sıfırlamada olduğu gibi) bildirir; yeniden gönderim ve doğrulama hataları genel yanıtlıdır.
- Doğrulama token'ları, süresi dolan/kullanılmış `auth_tokens` satırlarını silen temizlik göreviyle birlikte temizlenir.

## 5. API özeti

| Yöntem | Yol | Gövde | Yanıt |
|---|---|---|---|
| `POST` | `/api/auth/register` | `{ email, password, displayName }` | `201 { user, tokens }` veya doğrulama açıksa `201 { user, tokens: null, verificationRequired: true }` |
| `POST` | `/api/auth/login` | `{ email, password }` | `200 { user, tokens }`; doğrulanmamışsa `403 EMAIL_NOT_VERIFIED` |
| `POST` | `/api/auth/verify-email` | `{ token }` | `200 { user, tokens }`; geçersiz/süresi dolmuş/kullanılmışsa `400 INVALID_VERIFICATION_TOKEN` |
| `POST` | `/api/auth/verify-email/resend` | `{ email }` | Her durumda `200 { ok: true }` |
| `GET` | `/api/dev/emails` | — | Yalnızca dev/test + `EMAIL_DEV_OUTBOX=true`: son geliştirme e-postaları |

`UserDto` artık `emailVerified: boolean` alanı içerir; `/api/me`, giriş, kayıt ve doğrulama yanıtlarında döner.

## 6. Veritabanı

- `users.email_verified_at TEXT NULL` — doluysa adres doğrulanmıştır.
- Eski veritabanları için migration: sütun yoksa eklenir ve mevcut hesaplar (`created_at` değeriyle) doğrulanmış sayılır. Böylece yükseltme sonrası mevcut kullanıcılar kilitlenmez.
- Token'lar `auth_tokens` tablosunda (`kind = 'email_verify'`) tutulur; şifre sıfırlama ile aynı altyapıyı paylaşır.

## 7. Testler ve kanıt

### Sunucu testleri (`apps/server/test/email-verification.test.ts`)

- Doğrulama zorunluyken kayıt token vermez, `emailVerified: false` döner ve bağlantılı e-posta üretir; görünen ad HTML'de kaçışlanır, parola e-postada yoktur.
- Doğrulanmamış kullanıcı doğru parolayla 403 `EMAIL_NOT_VERIFIED`, yanlış parolayla 401 alır.
- Geçersiz, süresi dolmuş ve tekrar kullanılan token 400 döner.
- Geçerli token doğrular, oturum açar, `/api/me` ve giriş `emailVerified: true` döner.
- Yeniden gönderim yeni token üretir, önceki bağlantıyı iptal eder; doğrulanmış ve bilinmeyen e-posta için e-posta göndermez, genel yanıt döner.
- Doğrulama zorunlu değilken kayıt doğrudan oturum açar, `emailVerified: true` döner ve e-posta göndermez.
- Yapılandırma testi: üretimde varsayılan açık, `false` ile kapatılabilir; geliştirmede varsayılan kapalı, `true` ile açılır.

### Tarayıcı E2E'si (`e2e/email-verification-test.mjs`)

API `REQUIRE_EMAIL_VERIFICATION=true`, `EMAIL_DEV_OUTBOX=true`, `APP_PUBLIC_URL=http://127.0.0.1:4173` ve temiz veritabanıyla çalıştırılır:

1. Kayıt → doğrulama paneli görünür, uygulama açılmaz, `localStorage`'da oturum anahtarı yoktur.
2. API girişi 403 `EMAIL_NOT_VERIFIED` döner.
3. Geliştirme e-posta kutusundan ilk bağlantı alınır.
4. Arayüzden “Doğrulama e-postasını tekrar gönder” → ikinci e-posta; eski token API'de 400 döner.
5. Yeni bağlantı tarayıcıda açılır → uygulama açılır, kullanıcı çevrimiçi olur, `?verify=` URL'den temizlenir, oturum saklanır.
6. API girişi 200 ve `emailVerified: true`; `/api/me` 200.

Kanıt: [`email-verification-e2e-evidence.json`](email-verification-e2e-evidence.json); ekran görüntüleri: [`screenshots/13-eposta-dogrulama-bekliyor.png`](screenshots/13-eposta-dogrulama-bekliyor.png), [`screenshots/14-eposta-dogrulandi.png`](screenshots/14-eposta-dogrulandi.png).

### Çalıştırma

```powershell
# Temiz DB ile, doğrulama zorunlu API
$env:REQUIRE_EMAIL_VERIFICATION='true'; $env:EMAIL_DEV_OUTBOX='true'
$env:APP_PUBLIC_URL='http://127.0.0.1:4173'
npm run start:server

# Ayrı terminalde
npm run test:e2e:verify
```

## 8. Bilinen sınırlar ve kalan işler

- **Gerçek SMTP teslimi** ve SPF/DKIM/DMARC yapılandırması bu ortamda test edilmedi; e-posta gönderimi istek içinde beklenir, kuyruk/yeniden deneme yoktur.
- **Alıcı başına kota / kötüye kullanım koruması** yoktur; yalnızca IP tabanlı hız sınırı (dakikada 20 auth isteği) vardır. Yeniden gönderim spam'ini engellemek için e-posta başına kota, e-posta doğrulama bağlantısına tıklama izleme ve bounce yönetimi eklenmelidir.
- **E-posta değiştirme akışı** yoktur; kullanıcı adresini değiştiremez (yeni adresin ayrıca doğrulanması gerekir).
- **Doğrulanmamış hesapların temizliği** yoktur (tanımsız süre sonunda silme veya hatırlatma e-postası).
- **Mobil derin bağlantı** yoktur; doğrulama bağlantısı web'de açılır.
- **MFA/2FA, oturum yönetimi, erişim token'ının anında iptali** ve **telefon/SMS doğrulaması** yoktur.
- Doğrulama zorunluluğu kayıt anında uygulanır; üretimde `false` seçilirse doğrulanmamış hesaplar oluşabilir. Bu bilinçli bir yapılandırma tercihidir.
- E-posta adresi büyük/küçük harf duyarsız normalize edilir (`trim().toLowerCase()`); uluslararasılaştırılmış adreslerde IDN/punycode normalizasyonu yapılmaz.
