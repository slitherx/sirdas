# Yayın hazırlığı: veri indirme, güvenlik başlıkları, CI ve dağıtım

> **Durum:** Hesap verisi indirme (KVKK/GDPR), API + web için güvenlik başlıkları/CSP, aynı-origin dağıtım desteği, GitHub Actions CI iş akışı ve örnek Nginx yapılandırması eklendi. **31/31 sunucu testi** ve **8 tarayıcı E2E'si** bu ortamda geçti. CI iş akışı GitHub'da henüz çalıştırılmadı; Nginx yapılandırması bu ortamda koşulmadı; Docker imajı yoktur. Bağımsız güvenlik denetimi, native mağaza derlemeleri ve üretim altyapısı (Postgres/Redis/nesne deposu/TLS) bu turun dışındadır.

## 1. Hesap verisi indirme

Veri sahibi (KVKK m.11 / GDPR m.15–20) talebi için kullanıcı, hesabına giriş yapmışken parolasını yeniden girerek sunucudaki verilerinin JSON kopyasını indirebilir.

### API

`POST /api/account/export` — Bearer token + `{ password }`; parola scrypt ile doğrulanır. Yanlış parolada `401 INVALID_PASSWORD` döner ve veri verilmez. Doğru parolada `Cache-Control: no-store` ile `{ export: AccountExport }` döner. Hız sınırı diğer auth uç noktalarıyla aynıdır (IP başına dakikada 20).

### Dışa aktarım içeriği

```json
{
  "formatVersion": 1,
  "exportedAt": "ISO zaman",
  "profile": { "id", "email", "displayName", "createdAt", "emailVerified" },
  "devices": [{ "deviceId", "name", "platform", "registrationId", "identity", "createdAt" }],
  "envelopeMetadata": [{ "id", "direction", "senderUserId", "senderDeviceId", "recipientUserId",
                         "recipientDeviceId", "clientMessageId", "createdAt", "deliveredAt", "readAt" }],
  "receiptEvents": [{ "seq", "messageId", "clientMessageId", "status", "at" }],
  "attachments": [{ "id", "sizeBytes", "ciphertextSha256", "createdAt",
                    "grants": [{ "recipientUserId", "createdAt" }] }],
  "attachmentGrants": [{ "attachmentId", "ownerUserId", "recipientUserId", "createdAt" }],
  "sessions": [{ "deviceId", "createdAt", "expiresAt", "revokedAt" }],
  "notes": ["..."]
}
```

**Dahil edilenler:** profil, cihaz kayıtları ve açık anahtarlar, kullanıcının gönderdiği/alınan zarfların teslim/okundu üst verisi, bu kullanıcının gönderdiği mesajlara ait makbuz olayları, sahip olduğu eklerin üst verisi ve indirme yetkileri, başkalarının eklerinde kendisine verilen yetkiler, oturum üst verisi (cihaz numarası, oluşturma/son kullanma/iptal zamanı).

**Dahil edilmeyenler (bilinçli):**

- Parola karması, token karmaları, ham refresh/erişim anahtarları, e-posta doğrulama/şifre sıfırlama bağlantıları.
- **Düz metin mesaj içerikleri ve medya dosya baytları** — sunucuda tutulmaz; cihazdadır. Zarf şifreli metni teslimden sonra silindiği için dışa aktarıma girmez.
- Başka kullanıcıların profilleri, cihazları, oturumları veya ek sahiplikleri. (Karşılıklı yazışmalarda zarf üst verisi doğal olarak karşı tarafın kullanıcı/cihaz kimliğini ve zamanı içerir.)

### Web arayüzü

Kişi listesi altbilgisinde **Verilerim** → modal: açıklama, parola alanı, **Verilerimi indir**. İndirme tarayıcıda `sirdas-verilerim-YYYY-MM-DD.json` dosyası olarak başlar; başarıda “Veri dosyanız indirildi.” gösterilir. Hata (yanlış parola/ağ) modalda kalır. Mobilde bu arayüz yoktur; API ve `client-core` yöntemi (`api.exportAccount`) mobilden çağrılabilir.

### Sınırlar

- Yalnızca **sunucudaki** verilerin kopyasıdır; cihazdaki mesaj geçmişi, medya, doğrulama durumu ve Sinyal anahtarları dışa aktarılmaz. Cihaz verisi kullanıcının tarayıcı/uygulama deposundadır.
- Eşzamanlı (asenkron iş kuyruğu) değil, istek içinde üretilir; veri hacmi küçüktür (şifreli metin ve medya yok). İleride cihaz verisi/medya için ayrı, şifreli bir yedekleme akışı gerekir.
- Parola yeniden doğrulaması vardır; MFA/2FA yoktur. Dışa aktarım hesabı silmez; silme ayrı akıştır.
- İndirilen dosya cihazda düz metin JSON'dur; kullanıcı güvenli saklamalıdır.

## 2. Güvenlik başlıkları ve CSP

### API (`apps/server/src/app.ts`)

Her API yanıtına `onSend` kancasıyla eklenir:

| Başlık | Değer |
|---|---|
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `no-referrer` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` |
| `Cache-Control` | Rota belirtmediyse `no-store` (ek indirmede `private, no-store`) |
| `Strict-Transport-Security` | Yalnızca `NODE_ENV=production` iken `max-age=31536000; includeSubDomains` |

API JSON/ikili veri döndürür; CSP belge/script çalıştırmayı tamamen kapatır. CORS ayarları değişmedi (`Authorization`, `Content-Type`, `X-Sirdas-Device`).

### Web (üretim çıktısı / önizleme)

`vite.config.ts` içindeki `preview.headers` ve `e2e/serve-static.mjs` aşağıdaki başlıkları gönderir:

- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- CSP:
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self' http://127.0.0.1:4000 http://localhost:4000 ws://127.0.0.1:4000 ws://localhost:4000; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`.
- Önizleme CSP'si yalnızca geliştirme/önizleme API adreslerine (127.0.0.1/localhost:4000) izin verir. Üretimde `deploy/nginx.conf` aynı-origin için `connect-src 'self' ws: wss:` kullanır.
- `style-src` içinde `'unsafe-inline'` gereklidir: React Native Web/Expo reset bloğu ve bazı React satır içi stilleri bunu kullanır. Script'ler yalnızca aynı origin'den yüklenir; satır içi script yoktur.
- Görseller `blob:` (şifreli ek önizlemesi) ve `data:` (favicon) kaynaklarına izin verir.

Bu başlıklar **önizleme ve örnek Nginx** içindir; uygulamayı farklı bir statik barındırıcıya (S3+CloudFront, Netlify, Vercel vb.) koyarsanız aynı başlıkları orada tanımlamalısınız.

### Üretimde HSTS ve TLS

TLS sonlandırma Nginx/Cloudflare/ALB gibi bir katmanda yapılmalıdır. API `NODE_ENV=production` iken HSTS gönderir; web statik yanıtlarına HSTS'yi TLS sonlandıran katman eklemelidir. `Strict-Transport-Security` yalnızca HTTPS üzerinden anlamlıdır; geliştirmede bilinçli olarak eklenmez.

## 3. Aynı-origin dağıtım

Web istemcisi iki modda derlenebilir:

- **Ayrık API (geliştirme/varsayılan):** `VITE_API_URL=http://127.0.0.1:4000` (veya üretim API adresi). CORS `WEB_ORIGIN` ile izin verilir.
- **Aynı origin (önerilen üretim):** `VITE_API_URL=''` ile derlenir. `apps/web/src/lib/api.ts`, boş değeri `window.location.origin` olarak yorumlar; API ve WebSocket aynı origin'den çağrılır. CORS'a gerek kalmaz.

### Örnek Nginx (`deploy/nginx.conf`)

- Statik dosyalar: `apps/web/dist` → `/usr/share/nginx/html`.
- `/api/` → `http://api:4000` (`client_max_body_size 17m`, 90 sn okuma).
- `/ws` → `http://api:4000` (HTTP/1.1 + `Upgrade`/`Connection`).
- Web CSP'si `connect-src 'self' ws: wss:`, güvenlik başlıkları tüm yanıtlarda.
- SPA geri dönüşü: `try_files $uri $uri/ /index.html`.

**Ters vekil arkasında `TRUST_PROXY=true`** ayarlanmalıdır; aksi hâlde API hız sınırı ve günlüklerde tüm istekler vekil IP'siyle görünür. Doğrudan internete açık değilse `X-Forwarded-For` sahteciliğine karşı dikkat edin; yalnızca güvenilir vekil arkasında açın.

### Üretim ortam değişkenleri (kontrol listesi)

| Değişken | Üretim değeri |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` / `HOST` | `4000` / `0.0.0.0` (yalnızca iç ağ/vekil) |
| `JWT_SECRET` | En az 32 bayt rastgele sır (secret manager) |
| `WEB_ORIGIN` | Web origin'i (aynı-origin ise de yine tanımlayın; CORS için) |
| `SIRDAS_DB` | Kalıcı diskte mutlak yol |
| `SMTP_HOST` + `SMTP_PORT`/`SMTP_SECURE`/`SMTP_USER`/`SMTP_PASSWORD` | Zorunlu; `EMAIL_FROM` kurumsal gönderen |
| `APP_PUBLIC_URL` | Herkese açık HTTPS web adresi |
| `REQUIRE_EMAIL_VERIFICATION` | Varsayılan `true`; kapatmak açık tercih |
| `EMAIL_DEV_OUTBOX` | `false` (rota üretimde zaten kaydedilmez) |
| `PUSH_ENABLED` / `EXPO_ACCESS_TOKEN` | Mobil push etkinse |
| `ENVELOPE_RETENTION_DAYS` / `ATTACHMENT_RETENTION_DAYS` | Varsayılan 30 gün |
| `TRUST_PROXY` | Ters vekil arkasında `true` |
| `VITE_API_URL` | Aynı-origin için boş; ayrık API için tam adres |

## 4. CI (GitHub Actions)

`.github/workflows/ci.yml` iki iş içerir:

1. **test:** `npm ci --ignore-scripts` → `npm run typecheck` → `npm run build` → `npm test` (31 sunucu/entegrasyon testi).
2. **e2e-web:** API + Vite önizlemesini başlatır, sağlık kontrollerini bekler ve sırayla `browser-test.mjs`, `attachments-test.mjs`, `data-export-test.mjs` çalıştırır (gerçek Chrome, Ubuntu runner). Başarısızlıkta API/web günlükleri, kanıt JSON'ları ve ekran görüntüleri artefakt olarak yüklenir.

Notlar:

- Node 22 kullanılır (yerel doğrulama Node 26 ile yapıldı); `node:sqlite` için Node ≥22.18 gerekir.
- Diğer E2E'ler (mobil, çoklu cihaz, güvenlik numarası, e-posta doğrulama, şifre sıfırlama) bu ortamda yerel olarak geçti; CI'ya eklenmeleri önerilir (her biri temiz veritabanı/API gerektirir; ayrı iş veya sunucu yeniden başlatma ile).
- CI iş akışı bu oturumda GitHub üzerinde çalıştırılmadı; adımlar yerel komutların aynısıdır. İlk çalıştırmada `actions/*` sürümleri ve runner Chrome yolu doğrulanmalıdır.

## 5. Doğrulama

- **31/31 sunucu testi:** +`account-export.test.ts` (parola zorunluluğu, içerik kapsamı, sırların ve başka kullanıcıların dışarıda kalması) ve +API güvenlik başlıkları birim testi.
- **8 tarayıcı E2E'si (güncel kod, CSP açık):** web, mobil (Expo web), çoklu cihaz, güvenlik numarası, şifre sıfırlama, e-posta doğrulama, şifreli ekler ve yeni **veri dışa aktarımı + güvenlik başlıkları**.
- Veri dışa aktarımı E2E'si: web/API güvenlik başlıkları doğrulandı; Alice "Verilerim" modalından JSON indirdi (`sirdas-verilerim-YYYY-MM-DD.json`); dosyada profil, cihaz, zarf/makbuz üst verisi ve oturumlar var; parola karması, token karması, refresh token, parola veya mesaj içeriği yok; yanlış parola API'de 401; başarılı yanıt `Cache-Control: no-store`.
- Tip denetimi, tüm derlemeler (`npm run build`) ve `npm ci --dry-run` başarılı; demo veritabanı boş.

Kanıt: [`data-export-e2e-evidence.json`](data-export-e2e-evidence.json), ekran görüntüsü: [`screenshots/25-verilerim.png`](screenshots/25-verilerim.png).

### Çalıştırma

```powershell
# Temiz veritabanı + API (EMAIL_DEV_OUTBOX=true, APP_PUBLIC_URL=http://127.0.0.1:4173)
npm run start:server
npm run preview -w @sirdas/web

# Ayrı terminalde
npm run test:e2e:export
```

## 6. Yayın öncesi kalan kritik işler

- **Bağımsız güvenlik denetimi** ve sızma testi; bulguların kapatılması.
- **TLS/HSTS, WAF/DDoS, sır yönetimi, yedekleme/geri yükleme tatbikatı, izleme/alarm, olay müdahale planı.**
- **Postgres + Redis + nesne deposu** geçişi; çok örnekli API/WS; dağıtık hız sınırı ve WS pub/sub.
- **Native iOS/Android derlemeleri**, mağaza formları, gizlilik politikası/KVKK aydınlatma, DPIA, veri işleyen sözleşmeleri.
- **Docker/container imajı, IaC, mavi-yeşil dağıtım/geri alma** bu depoda yoktur; Nginx örneği referanstır.
- **Veri dışa aktarımının cihaz verisini kapsaması** (şifreli geçmiş yedeği) ve medya dosyalarının dışa aktarımı ayrı tasarım gerektirir.
- **MFA/2FA, oturum listesi/uzaktan çıkış, şüpheli giriş bildirimi, e-posta değiştirme, telefon doğrulaması** gibi hesap güvenliği özellikleri eksiktir.
- CI'ya kalan E2E'lerin ve (varsa) native build'lerin eklenmesi.
- Güvenlik başlıklarının gerçek üretim dağıtımında (CDN/statik barındırıcı) doğrulanması; CSP'nin nonce/hash tabanlı sıkılaştırılması.

## 7. Bilinen sınırlar

- Veri dışa aktarımı yalnızca sunucu verisini kapsar; cihazdaki düz metin geçmiş/medya ve Sinyal anahtarları dışarıda kalır.
- Dışa aktarım JSON'dur; CSV/PDF yoktur, ZIP içinde medya yoktur. Asenkron iş kuyruğu yoktur.
- Web/mobil önizleme CSP'si geliştirme API adreslerine sabitlenmiştir; üretimde Nginx/CDN CSP'si kullanılmalıdır.
- Nginx örneği bu ortamda çalıştırılmadı; TLS bloğu, gerçek alan adı, güvenlik duvarı kuralları ve HSTS ön yüklemesi eklenmelidir.
- `TRUST_PROXY=true` yalnızca güvenilir vekil arkasında kullanılmalıdır; aksi hâlde istemciler `X-Forwarded-For` ile IP değiştirebilir.
- CI iş akışı GitHub'da koşulmadı; Docker imajı ve otomatik dağıtım yoktur.
- Veri dışa aktarımı parola ile korunur; MFA yoktur ve indirilen dosya cihazda şifresiz JSON olarak kalır.
