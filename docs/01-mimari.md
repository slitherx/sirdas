# Mimari

Bu belge, bu depodaki MVP'nin nasıl çalıştığını ve üretimde nereye evrilmesi gerektiğini anlatır.

## 1. Genel bakış

```
                          ┌──────────────────────────────────────────┐
                          │               Kullanıcı cihazı           │
                          │                                          │
  ┌───────────────────────┤  Web: React + Vite                       │
  │                       │   ├─ MessengerEngine (akış, makbuz, WS)  │
  │                       │   ├─ OpenE2EE SDK (PQXDH/Double Ratchet) │
  │                       │   ├─ IndexedDB: signal-protocol-storage  │
  │                       │   └─ IndexedDB: sirdas-local (geçmiş)    │
  │                       └───────────────┬──────────────────────────┘
  │                                       │ HTTPS REST + WSS
  │                                       │ yalnızca opak zarf / açık anahtar
  │                                       ▼
  │                       ┌──────────────────────────────────────────┐
  │                       │ apps/server                              │
  │                       │  Fastify 5 + @fastify/cors + rate-limit  │
  │                       │  ├─ Auth (scrypt, JWT HS256, refresh)    │
  │                       │  ├─ Store (node:sqlite)                  │
  │                       │  ├─ RealtimeHub (ws)                     │
  │                       │  └─ Routes (auth, devices, messages)     │
  │                       └──────────────────┬───────────────────────┘
  │                                          │
  │                                SQLite (dev) / Postgres (üretim)
  │
  └── Mobil (mevcut iskelet): Expo / React Native
        ├─ @sirdas/client-core (web ile ortak motor)
        ├─ OpenE2EE SDK + expoStore() (SQLCipher, native)
        ├─ SecureStore / Keychain anahtarı
        └─ aynı REST/WSS sözleşmesi
```

**Temel kural:** Düz metin yalnızca istemcide, SDK çağrıları sırasında ve cihazın yerel geçmiş deposunda bulunur. Sunucu; `envelopes.ciphertext` alanında yalnızca SDK'nın ürettiği base64 şifreli metni taşır. Teslimden sonra bu alan boşaltılır.

## 2. Bileşenler

| Bileşen | Sorumluluk |
|---|---|
| `apps/web` | React 19 + Vite. Kimlik akışı, cihaz hazırlığı, sohbet arayüzü, yerel geçmiş, WebSocket istemcisi. |
| `apps/mobile` | Expo 58 + React Native 0.88 iskeleti. Aynı akışların mobil arayüzü; native'de SQLCipher + SecureStore, Expo web'de IndexedDB. |
| `apps/server` | Fastify REST API, SQLite erişimi, WebSocket hub, kimlik doğrulama, prekey dağıtımı, zarf kuyruğu ve makbuzlar. Şifreleme yapmaz. |
| `apps/server/src/push.ts` | İçeriksiz push sağlayıcı soyutlaması: Expo Push Service istemcisi, no-op sağlayıcı, alıcı token'larına zarf kimliği gönderimi. |
| `apps/server/src/email.ts` | E-posta sağlayıcısı soyutlaması: SMTP (nodemailer) ve geliştirme konsolu/outbox sağlayıcısı. |
| `packages/client-core` | Platformdan bağımsız API istemcisi, cihaz hazırlığı, Sinyal oturum yöneticisi ve mesajlaşma motoru. Web ve mobil aynı kodu kullanır. |
| `packages/e2ee` | OpenE2EE SDK'yı sarmalar: cihaz istemcisi oluşturma, ilk prekey paketi ve yalnızca tek kullanımlık prekey yenileme yükü üretme, sunucu paketini SDK tipine dönüştürme. |
| `packages/shared` | Sunucu/web/mobil arasında paylaşılan DTO tipleri ve sabitler. |
| `e2e` | Gerçek Chrome'da iki izole profille çalışan web ve mobil (Expo web) tarayıcı testleri. |

### 2.1 Web istemcisi katmanları

| Dosya | Görev |
|---|---|
| `src/lib/api.ts` | `fetch` sarmalayıcısı, token saklama, 401'de tek uçuşlu refresh, hata tipleri. |
| `src/lib/signal.ts` | Tarayıcıdaki tek E2EE oturumu: `indexedDbStore()`, `createE2eeClient()`, kapatma ve depo temizleme. |
| `src/lib/device.ts` | Kayıt sonrası cihaz hazırlığı: yerel kimlik ile sunucudaki kimliği karşılaştırma, gerekirse yeni cihaz kaydı + prekey yükleme. |
| `src/lib/localdb.ts` | `idb` ile `sirdas-local`: mesajlar + meta (`lastReceiptSeq`, kişi/cihaz kimlik parmak izleri). |
| `src/lib/messenger.ts` | `MessengerEngine`: WebSocket, yeniden bağlanma, gelen zarfı çözme, giden mesajı şifreleme, makbuzlar, oturum kurma/yenileme. |
| `src/App.tsx` | Oturum yaşam döngüsü: geri yükleme, cihaz hazırlama, sohbet, hata, çıkış. |
| `src/components/AuthScreen.tsx` | Giriş/kayıt. |
| `src/components/ChatApp.tsx` | Kişi listesi, sohbet, balonlar, tikler, mobil düzen, bildirimler. |

**Neden `StrictMode` yok?** Sinyal protokolü deposu aynı origin'de tekildir. Geliştirme modundaki çift mount, aynı depoyu iki kez açıp oturum durumunu bozabilir. Bir sonraki adım, iki sekme/örnek arasında kilitleme ve tek lider sekme politikasıdır.

### 2.2 Sunucu katmanları

- `src/index.ts` — ortam yükleme, DB açma, temizlik zamanlayıcısı, graceful shutdown.
- `src/app.ts` — Fastify kurulumu, CORS, rate limit, güvenlik başlıkları, hata/404 işleyicileri, WebSocket hub'ını HTTP sunucusuna bağlama.
- `src/routes.ts` — tüm HTTP uç noktaları; zod ile gövde doğrulama.
- `src/store.ts` — SQL ve işlemler; prekey'in atomik tüketimi, idempotent zarf ekleme, makbuz olayları.
- `src/ws.ts` — tek kullanımlık, 30 sn ömürlü WebSocket biletleri; bağlantı haritası; mesaj/makbuz/cihaz değişimi bildirimleri; kalp atışı.
- `src/push.ts` — `PushProvider` arayüzü, `ExpoPushProvider`, `NoopPushProvider`, `sendNewMessagePush`.
- `src/email.ts` — `EmailProvider`, `SmtpEmailProvider`, `ConsoleEmailProvider`, `createEmailProvider`.
- `src/auth.ts` — scrypt parola karması, JWT imza/doğrulama, refresh token hash'i.
- `src/config.ts` — ortam değişkenleri; üretimde `JWT_SECRET` ve `WEB_ORIGIN` zorunlu.
- `src/db.ts` — `node:sqlite` bağlantısı, şema.

## 3. HTTP API sözleşmesi

| Yöntem | Yol | Yetki | Görev |
|---|---|---|---|
| `GET` | `/api/health` | — | Sağlık kontrolü |
| `POST` | `/api/auth/register` | — | Hesap oluştur; token çifti döndür. E-posta doğrulaması zorunluysa `{user, tokens:null, verificationRequired:true}` döndür ve doğrulama e-postası gönder |
| `POST` | `/api/auth/login` | — | Giriş; token çifti döndür. Doğrulanmamış hesap için 403 `EMAIL_NOT_VERIFIED` |
| `POST` | `/api/auth/refresh` | refresh token (+ cihaz başlığı) | Refresh token'ı döndür (eski token iptal); cihaza bağlı token yalnızca aynı cihazdan ve cihaz etkinse yenilenir |
| `POST` | `/api/auth/password/forgot` | — | E-posta varsa sıfırlama bağlantısı gönder; her durumda `{ok:true}` |
| `POST` | `/api/auth/password/reset` | — | Token + yeni parola; token'ı tüket, parolayı güncelle, tüm refresh oturumlarını iptal et |
| `POST` | `/api/auth/verify-email` | — | E-posta doğrulama token'ını tüket, hesabı doğrula ve oturum aç |
| `POST` | `/api/auth/verify-email/resend` | — | Doğrulanmamış hesaba yeni bağlantı gönder; her durumda `{ok:true}` |
| `POST` | `/api/auth/logout` | — | Refresh token'ı iptal et |
| `GET` | `/api/me` | Bearer | Oturumdaki kullanıcı |
| `POST` | `/api/account/delete` | Bearer + parola | Hesabı ve ilişkili tüm verileri kalıcı olarak sil; açık oturumları kapat |
| `GET` | `/api/dev/emails` | — (yalnızca dev/test) | `EMAIL_DEV_OUTBOX=true` ve üretim dışıysa son geliştirme e-postalarını döndür |
| `GET` | `/api/users` | Bearer | Diğer kullanıcıların dizini (ID + görünen ad) |
| `POST` | `/api/devices/register` | Bearer | Yeni cihaz ekle (1–5; eski cihazlara dokunmaz); kullanıcı başına en fazla 5 cihaz |
| `GET` | `/api/devices` | Bearer | Kendi cihaz listesi + `currentDeviceId` |
| `DELETE` | `/api/devices/:deviceId` | Bearer + cihaz | Başka bir cihazı kaldır; refresh token'larını iptal et, WS'ini kapat, zarflarını sil |
| `POST/GET/DELETE` | `/api/devices/link/requests[/:id[/packet]]` | Bearer + cihaz | Cihaz bağlama isteği oluştur/oku; şifreli hesap kimliği paketini yalnızca bağlı farklı bir cihaz yazabilir; isteği sahibi silebilir |
| `GET` | `/api/devices/me` | Bearer | Bu kullanıcının etkin cihazı |
| `PUT` | `/api/devices/me/keys` | Bearer | Açık kimlik + imzalı prekey + son çare KEM + tek kullanımlık prekey havuzu yükle |
| `GET` | `/api/devices/me/prekeys` | Bearer | Kullanılabilir tek kullanımlık EC/KEM sayıları ve tüm zamanların en büyük key ID'leri |
| `POST` | `/api/devices/me/one-time-prekeys` | Bearer | Yalnızca yeni EC/KEM tek kullanımlık prekey ekle (imzalı/son çare anahtarlara dokunmaz) |
| `POST` | `/api/devices/me/push-token` | Bearer | Expo push token'ını bu cihaza kaydet/güncelle (içeriksiz bildirimler için) |
| `DELETE` | `/api/devices/me/push-token` | Bearer | Bu cihazın push token'ını sil |
| `GET` | `/api/users/:userId/devices` | Bearer | Kullanıcının etkin cihazları ve açık kimlikleri |
| `GET` | `/api/users/:userId/devices/:deviceId/bundle` | Bearer | **Atomik olarak** bir EC ve bir KEM tek kullanımlık prekey tüketip paket döndür |
| `POST` | `/api/messages` | Bearer | Opak zarf gönder (aynı `clientMessageId` idempotent) |
| `POST` | `/api/attachments` | Bearer | Ham `application/octet-stream` şifreli blob yükle (≤ 16 MB); sahip ve SHA-256 kaydı |
| `GET` | `/api/attachments/:id` | Bearer | Eki indir; yalnızca sahip veya mesajla yetkilendirilmiş alıcı (aksi hâlde 404) |
| `GET` | `/api/messages/pending` | Bearer | Teslim edilmemiş zarflar |
| `POST` | `/api/messages/:id/delivered` | Bearer (alıcı) | Teslim makbuzu; zarfın şifreli metnini sil |
| `POST` | `/api/messages/:id/read` | Bearer (alıcı) | Okundu makbuzu (gerekirse önce teslim) |
| `GET` | `/api/receipts?since=N` | Bearer (gönderen) | `seq > N` makbuz olaylarını yakala |
| `POST` | `/api/ws-ticket` | Bearer | 30 sn geçerli, tek kullanımlık WebSocket bileti |
| `GET` (upgrade) | `/ws?ticket=...` | bilet | WebSocket: `ready`, `message`, `receipt`, `device_replaced` |

Kimlik doğrulama: `Authorization: Bearer <accessToken>`. Erişim token'ı 15 dakika; refresh token 30 gün, tek kullanımlık ve döndürülür (reuse tespitinde 401).

## 4. Veri modeli

```text
users(id PK, email UNIQUE, display_name, password_hash, created_at)
refresh_tokens(id PK, user_id FK, token_hash UNIQUE, expires_at, revoked_at, created_at)
auth_tokens(id PK, user_id FK, kind, token_hash UNIQUE, expires_at, used_at, created_at)

devices(id PK, user_id FK, device_id, name, platform,
        registration_id, identity_key, ec_signed_pre_key, kem_last_resort_pre_key, created_at,
        UNIQUE(user_id, device_id))
ec_one_time_prekeys(id PK, device_row_id FK, key_id, public_key, consumed_at,
                    UNIQUE(device_row_id, key_id))
kem_one_time_prekeys(id PK, device_row_id FK, key_id, public_key, signature, consumed_at,
                     UNIQUE(device_row_id, key_id))

envelopes(id PK, sender_user_id, sender_device_id, recipient_user_id, recipient_device_id,
          client_message_id, ciphertext, created_at, delivered_at, read_at,
          UNIQUE(sender_user_id, sender_device_id, client_message_id))
receipt_events(seq AUTOINCREMENT PK, sender_user_id, message_id, client_message_id, status, at)
attachments(id PK, owner_user_id FK, ciphertext BLOB, ciphertext_size, ciphertext_sha256, created_at)
attachment_grants(attachment_id FK, recipient_user_id FK, created_at, PK(attachment_id, recipient_user_id))

device_push_tokens(device_row_id PK FK, token, provider, updated_at)
```

- `identity_key`, `ec_signed_pre_key`, `kem_last_resort_pre_key` ve prekey satırları **yalnızca açık** materyal içerir.
- Özel anahtarlar hiçbir tabloda yoktur.
- `envelopes` satırı teslimden sonra metadata ile kalır: idempotentlik ve makbuz/retention için. `ciphertext` teslimde boşaltılır; satırlar varsayılan 30 gün sonra temizlenir.
- `receipt_events.sender_user_id` alıcıya değil, mesajı gönderen kullanıcıya aittir; gönderen çevrimdışıyken makbuzların yakalanmasını sağlar.
- `device_push_tokens` cihaz başına tek token tutar; cihaz kaldırılınca cascade silinir, aynı token başka cihaza kaydedilirse eskisinden taşınır. Push yalnızca zarfın hedef cihazına gider.
- `device_link_requests` kısa ömürlü (5 dk) cihaz bağlama isteklerini tutar: yeni cihazın geçici açık anahtarı ve mevcut cihazın bıraktığı şifreli aktarım paketi. Sunucu bağlantı kodunu, eşleme sırrını veya hesap kimliğini göremez.
- `envelopes` tekilliği alıcı cihazını da içerir; `refresh_tokens.device_id` token'ın bağlı olduğu cihazı tutar.
- `auth_tokens` şifre sıfırlama ve e-posta doğrulama gibi tek kullanımlık işlemlerin **yalnızca SHA-256 karmasını** tutar; süre/tek kullanım kontrolü uygulama katmanında yapılır, süresi dolan/kullanılmış satırlar temizlik göreviyle silinir. `users.email_verified_at` doluysa e-posta doğrulanmıştır; eski veritabanlarında sütun eklenir ve mevcut hesaplar doğrulanmış sayılır.

## 5. Akışlar

### 5.1 Kayıt ve cihaz hazırlığı

1. Kullanıcı e-posta/şifre ile kaydolur; erişim + refresh token alır.
2. `bootstrapDevice(userId)`:
   - Yerel sahiplik farklıysa SDK ve yerel geçmiş temizlenir.
   - `indexedDbStore()` açılır; `createE2eeClient({userId, deviceId: 1, storage})` ile kimlik/oturum deposu başlatılır.
   - Yerel kimlikten `createCompositeIdentityV1` hesaplanır; `GET /api/devices/me` ile karşılaştırılır.
   - Eşleşme yoksa: eski yerel kripto durumu silinir, `POST /api/devices/register` çağrılır, `createPreKeyUpload()` ile 40 EC + 8 KEM tek kullanımlık, bir imzalı EC ve bir son çare KEM üretilip yerel depoya yazılır; yalnızca açık paket `PUT /api/devices/me/keys` ile yüklenir.
   - Eşleşme varsa (sayfa yenileme): mevcut cihaz, anahtarlar ve oturumlar korunur.
3. `MessengerEngine.start()` kişileri, yerel geçmişi ve `lastReceiptSeq`'i yükler; WebSocket bileti alıp bağlanır.

### 5.2 İlk mesaj: oturum kurma

1. Alice, `GET /api/users/:bobId/devices` ile Bob'un cihazını ve açık kimliğini alır.
2. Yerel meta'da `identity:bob:1` yoksa veya değişmişse:
   - Eski oturum varsa `client.deleteSession(address)`.
   - `GET /api/users/:bobId/devices/1/bundle` sunucudan paketi alır; sunucu bir EC ve bir KEM tek kullanımlık anahtarı işlem içinde tüketir.
   - `client.establishSession(address, bundle)` PQXDH el sıkışmasını yapar.
   - Güncel kimlik parmak izi yerel meta'ya yazılır.
3. `client.encryptMessage(address, plaintext)` ilk mesajda PreKey mesajı (bu testte 2.736 karakter) üretir.
4. `POST /api/messages` zarfı kaydeder ve alıcı çevrimiçiyse WebSocket'ten iletir.
5. Bob'un istemcisi `GET /api/messages/pending` veya WebSocket `message` olayıyla zarfı alır; `client.decryptMessage(aliceAddress, ciphertext)` ilk mesajda oturumu kurar ve düz metni döndürür.
6. Bob yerel geçmişe yazar ve `delivered` çağrısı yapar; Alice'in istemcisine WebSocket `receipt` olayı gider.

### 5.3 Sonraki mesajlar

- Aynı oturum Double Ratchet ile ilerler; şifreli metin küçülür (testte 424–468 karakter).
- Bob yanıt verirken mevcut oturum (gelen prekey mesajıyla kurulan) kullanılır. Uygulama bunu `hasSession` + yerel kimlik meta'sı ile kontrol eder; gereksiz yeni el sıkışma yapmaz.
- Aynı sohbete giden mesajlar `peerQueues` ile sıraya alınır; ratchet durumu ve şifreleme sırası korunur.

### 5.4 Çevrimdışı teslim, teslim ve okundu

1. Alıcı çevrimdışıysa zarf `envelopes`'ta bekler; sunucu şifreli metni teslim edilene kadar tutar (en fazla 30 gün).
2. Alıcı bağlanınca `ready` olayı gelir; istemci `pending` ve `receipts?since=N` ile senkronize olur.
3. Alıcı zarfı çözüp yerel geçmişe yazdıktan sonra `POST /delivered` çağırır. Sunucu `delivered_at` yazar, `ciphertext`'i boşaltır ve gönderen için `delivered` makbuz olayı üretir.
4. Alıcı sohbeti açık ve görünür durumdayken `POST /read` çağırır; `read` makbuzu üretilir.
5. Gönderen çevrimiçiyse WebSocket `receipt`; değilse sonraki bağlantıda `GET /api/receipts?since=lastSeq`. `lastReceiptSeq` yerel meta'da saklanır.
6. Aynı `clientMessageId` ile tekrar gönderim yeni zarf üretmez (idempotentlik). Alıcı yerel anahtarla zaten kayıtlı mesajı görürse yeniden çözmez, yalnızca teslimi onaylar.

### 5.5 Sayfa yenileme

- Token'lar `localStorage`'da; `api.me()` ile oturum doğrulanır.
- `bootstrapDevice` yerel Sinyal kimliğinin sunucudakiyle eşleştiğini görür; yeni cihaz kaydı yapılmaz.
- Geçmiş `sirdas-local`'dan, Sinyal oturumları IndexedDB'den yüklenir. WebSocket yeniden bağlanır; bekleyen zarflar ve makbuzlar yakalanır.

### 5.6 Başka cihazda giriş

- Yeni tarayıcı/profil `POST /api/devices/register` çağırır. Sunucu, aynı kullanıcının eski cihaz satırlarını (ve ona ait bekleyen zarfları) siler; prekey'ler cascade silinir.
- Eski cihazın açık WebSocket bağlantısı `device_replaced` olayı ve `4001` kapanış koduyla kapatılır; arayüz "oturum sona erdi" katmanı gösterir. Eski cihazın yeni cihazın trafiğini çözmesi mümkün değildir (aynı `deviceId` ama farklı kimlik/anahtar).
- Karşı tarafın istemcisi bir sonraki gönderimde `devices` kimliğinin değiştiğini görür; eski oturumu silip yeni paketle yeniden el sıkışır.
- Bu bir **TOFU + kimlik değişimi algılama** mekanizmasıdır; güvenlik numarası doğrulaması değildir. Kullanıcıya "güvenlik numarası değişti" uyarısı henüz gösterilmez.

### 5.7 Prekey tüketimi

`Store.fetchBundle` tek bir `BEGIN IMMEDIATE` işlemi içinde:

1. Cihazın imzalı EC prekey'ini ve kimliğini okur.
2. Kullanılmamış en eski EC tek kullanımlık anahtarı seçer, `consumed_at`'i koşullu `UPDATE ... WHERE consumed_at IS NULL` ile işaretler (etkilenen satır 1 değilse hata).
3. Aynısını KEM tek kullanımlık anahtarı için yapar.
4. EC/KEM tek kullanımlık yoksa null döner; KEM için son çare anahtarı pakete eklenir.

Tek süreç/tek SQLite bağlantısı olduğundan eşzamanlı istekler sıraya girer; `UNIQUE` kısıtları ikinci bir güvenlik ağıdır. Üretimde Postgres'e geçerken bu işlem `SELECT ... FOR UPDATE SKIP LOCKED` veya koşullu `UPDATE ... RETURNING` ile korunmalıdır.

### 5.8 Push ile çevrimdışı uyarı

1. Mobil istemci girişte Expo push token'ını `POST /api/devices/me/push-token` ile bu cihaza kaydeder; çıkışta siler.
2. `POST /api/messages` zarfı kaydettikten sonra alıcının cihazına WebSocket bağlantısı olup olmadığına bakar (`notifyMessage` dönen bağlantı sayısı).
3. Alıcı çevrimiçiyse yalnızca WebSocket teslimi yapılır. Değilse ve push token varsa Expo Push Service'e **içeriksiz** yük gider: genel başlık/gövde + `{ type: 'new_message', envelopeId }`.
4. Cihaz bildirimi alınca/tıklayınca `MessengerEngine.syncNow()` bekleyen zarfları REST'ten çeker ve SDK ile çözer.
5. Push hatası mesaj teslimini etkilemez; zarf bekleyen kuyrukta kalır. Aynı `clientMessageId` tekrarında push tekrarlanmaz.

Ayrıntı ve bilinen sınırlar: [`05-push.md`](05-push.md).

### 5.9 Prekey havuzu yenileme

1. `MessengerEngine`, akış başladığında, WebSocket `ready` olduğunda ve yeni bir gelen zarf çözüldükten sonra `PreKeyMaintainer.ensure()` çağırır (arka planda, hatalar yutulur).
2. Sunucudan `GET /api/devices/me/prekeys` alınır: tüketilmemiş EC/KEM sayıları ve tüm zamanların maksimum key ID'leri.
3. EC < 15 veya KEM < 3 ise yeni tek kullanımlık anahtarlar üretilir. Başlangıç ID'si `max(sunucudaki max*KeyId, yerel kalan max ID) + 1`'dir; böylece tüketilmiş eski ID'lerle çakışma olmaz.
4. `packages/e2ee` `createOneTimePreKeyUpload` yalnızca EC/KEM tek kullanımlık anahtarları üretir ve yerel depoya yazar; **imzalı EC prekey ve son çare KEM değiştirilmez**, böylece uçuş halindeki paketler bozulmaz.
5. `POST /api/devices/me/one-time-prekeys` yeni anahtarları `INSERT OR IGNORE` ile ekler; yanıt eklenen sayıları ve güncel durumu döndürür.
6. Aynı anda tek yenileme çalışır (`inFlight`).

Ayrıntı ve kalan rotasyon işleri: [`06-prekey.md`](06-prekey.md).

### 5.10 Hesap silme

1. Web/mobil arayüzde onay modalı açılır; kullanıcı parolasını girer.
2. `POST /api/account/delete` parolayı scrypt ile doğrular. Yanlışsa 401 `INVALID_PASSWORD`; hiçbir şey silinmez ve oturum sürer.
3. Tek transaction içinde: kullanıcıyla ilgili zarflar ve makbuz olayları, cihazlar (prekey'ler ve push token'ları cascade), refresh token'lar ve kullanıcı satırı silinir.
4. Kullanıcının açık WebSocket bağlantılarına `account_deleted` olayı gönderilir ve `4002` ile kapatılır.
5. İstemci token'ları temizler, motoru durdurur, yerel Sinyal deposunu ve geçmişi siler, giriş ekranına döner.

Alıcıların cihazlarındaki yerel kopyalar E2EE nedeniyle silinemez. Ayrıntı ve kalan yükümlülükler: [`07-hesap-silme.md`](07-hesap-silme.md).

### 5.11 Şifre sıfırlama

1. `POST /api/auth/password/forgot` e-posta biçimini doğrular. Kullanıcı varsa 32 baytlık token üretilir; `auth_tokens`'a tür `password_reset`, SHA-256 karma, 30 dk expiry ile yazılır; aynı kullanıcının eski kullanılmamış token'ları iptal edilir.
2. `EmailProvider` ile `APP_PUBLIC_URL/?reset=<token>` bağlantılı e-posta gönderilir. Bilinmeyen e-posta için de aynı `{ok:true}` dönülür.
3. `POST /api/auth/password/reset` token karmasını arar; süre/tek kullanım kontrolünden sonra tek transaction'da token'ı tüketir, parola karmasını günceller, tüm refresh token'ları ve kalan auth token'larını iptal eder.
4. Web arayüzü `/?reset=<token>` parametresini algılar; yeni şifreyi iki kez alır, başarıda URL'yi temizleyip giriş ekranına döner. Mobil yalnızca talep akışını gösterir; bağlantı web uygulamasında tamamlanır.

Ayrıntı ve kalan işler: [`08-sifre-sifirlama.md`](08-sifre-sifirlama.md).

### 5.12 E-posta doğrulama

1. `POST /api/auth/register`, doğrulama zorunluysa kullanıcıyı `email_verified_at = NULL` ile oluşturur; 32 baytlık token üretip `auth_tokens`'a `kind='email_verify'`, SHA-256 karma ve 24 saat expiry ile yazar; `APP_PUBLIC_URL/?verify=<token>` bağlantılı e-posta gönderir ve oturum token'ı vermez.
2. `POST /api/auth/login`, parola doğru olsa bile doğrulanmamış hesaba 403 `EMAIL_NOT_VERIFIED` döner. `requireUser` ve `POST /api/auth/refresh` de doğrulanmamış hesapları reddeder; böylece doğrulama zorunluluğu kayıt anından sonra da tutarlıdır.
3. `POST /api/auth/verify-email` token karmasını arar; tek transaction'da token'ı tüketir ve `email_verified_at` alanını doldurur; güncel kullanıcı ile oturum token'ları döner. Token tek kullanımlıktır, yeni doğrulama e-postası önceki kullanılmamış token'ları iptal eder.
4. `POST /api/auth/verify-email/resend`, her durumda `{ok:true}` döner; yalnızca var olan ve doğrulanmamış hesap için yeni bağlantı gönderir.
5. Web `/?verify=<token>` parametresini algılar, doğrulama başarılıysa URL'yi temizleyip uygulamayı açar; hata durumunda giriş ekranına hata mesajıyla döner. Mobil doğrulama paneli gösterir ve yeniden gönderim isteyebilir; bağlantı web'de açılır.

Ayrıntı ve kalan işler: [`09-eposta-dogrulama.md`](09-eposta-dogrulama.md).

### 5.13 Çoklu cihaz

1. Kullanıcı başına 1 birincil + 4 bağlı cihaz (toplam 5). Her cihaz kendi registrationId, imzalı EC prekey, son çare ML-KEM prekey'i ve tek kullanımlık EC/KEM havuzunu taşır; hesap kimliği (ACI) cihazlar arasında paylaşılır.
2. Yeni tarayıcı girişinde sunucu yeni bir cihaz satırı oluşturur. Cihaz 1 ise kimlik yerelde üretilir; cihaz 2–5 ise bağlama ekranı açılır. Yeni cihaz `prepareNewDeviceTransfer` ile geçici ECDH anahtarı + eşleme sırrı üretir; bağlantı kodu (`SIRDAS-LINK:v1:<requestId>:<qrYükü>`) kullanıcı tarafından mevcut cihaza kopyalanır.
3. Mevcut cihaz `verifyTransferQRCode` + `deriveTransferKeys` (secret ve iki geçici açık anahtarı bağlayan HKDF) ile anahtarları türetir; yalnızca ACI kimliğini `createDeviceBackup` ile dışa aktarır, AES-256-GCM + HMAC-SHA256 ile paketler ve sunucuya bırakır.
4. Yeni cihaz paketi doğrular/çözer, hesap kimliğini yerel depoya yazar, kendi registrationId'sini üretir, prekey yükler ve token'larını cihaza bağlar. Ayrıntı: [`10-coklu-cihaz.md`](10-coklu-cihaz.md).
5. Gönderim: alıcının anahtarı yüklü her cihazına ayrı Sinyal oturumu ve ayrı zarf; ardından kendi diğer cihazlarına aynı `clientMessageId` ile şifreli kopya (`sirdas-frame:v1:{"t":"sync",…}`). Makbuzlar `clientMessageId` üzerinden tüm cihazlarda eşlenir.
6. Cihaz kaldırma: cihaz satırı + bekleyen zarfları + refresh token'ları silinir; yalnızca o cihazın WS bağlantılarına `device_replaced`/`4001` gider; kalan cihazlar etkilenmez. Kaldırılan cihazın cihaza bağlı erişim token'ı `409 DEVICE_REPLACED` alır.

### 5.14 Güvenlik numarası ve kimlik değişimi

1. `client-core/src/security.ts`, yerel kompozit ACI kimliği ile `GET /api/users/:id/devices` yanıtındaki kişi kompozit kimliğini SDK `generateCompositeSafetyNumber` ile birleştirir: 60 haneli sayı, 30 emoji, QR verisi. Numara iki tarafta aynıdır; sunucuya gönderilmez.
2. Kişi başına durum yerel mesaj deposu meta alanında (`safety:summary`) tutulur: ilk görülen parmak izi (`knownHex`), doğrulanan parmak izi (`verifiedHex`), değişiklik zamanı (`changedAt`) ve ucuz ön kontrol için uzak kimliğin JSON'u.
3. Değişiklik algılama: gönderimdeki cihaz listesi (`observePeerDevices`), gelen mesaj çözme hatası (bir kez yeniden deneme), güvenlik ekranının açılması ve ilk gelen mesaj. SDK kişi kimliği değişimini `UntrustedIdentityError` ile engellediğinden motor `acceptContactIdentityRotation` ile yeni kimliği kabul eder ve eski oturumları siler; mesajlaşma uyarı eşliğinde sürer, `verifiedHex` düşer ve `changedAt` işaretlenir.
4. Kullanıcı “Numarayı doğruladım” dediğinde `verifiedHex = knownHex`, `changedAt = null` olur; uyarı bandı ve güvenlik bildirimi kalkar. Doğrulama cihaz başına yereldir; sunucuya veya diğer cihazlara yayılmaz.
5. Web arayüzü: sohbet başlığındaki güvenlik düğmesi (`Doğrula`/`Doğrulandı`/`Numara değişti`), kimlik değişiminde uyarı bandı, sayı + emoji + durum + doğrulama/kaldırma içeren modal. Ayrıntı: [`11-guvenlik-numarasi.md`](11-guvenlik-numarasi.md).

### 5.15 Şifreli ekler

1. Dosya baytları cihazda `@noble/ciphers` AES-256-GCM ile rastgele 256 bit anahtar + 96 bit nonce kullanılarak şifrelenir; düz metin SHA-256'sı hesaplanır. Şifreli blob `POST /api/attachments` ile yüklenir; sunucu yalnızca blob'u, boyutunu ve şifreli metin SHA-256'sını saklar.
2. Mesaj gönderilirken `attachmentId` bildirilir. Sunucu ekin sahibinin gönderen olduğunu doğrular ve alıcı kullanıcıya (tüm cihazlarına) `attachment_grants` ile indirme yetkisi verir; ek yoksa 404, başkasının ekiyse 403.
3. Ek üst verisi (`id`, anahtar, nonce, ad, MIME, boyut, düz metin SHA-256'sı) uçtan uca şifreli mesaj çerçevesinde taşınır: `sirdas-frame:v1:{"t":"attachment","a":{…},"b":"açıklama"}`; gönderenin diğer cihazlarına `sync-attachment` kopyası gider.
4. Alıcı motoru eki arka planda indirir, AES-GCM ile çözer, düz metin SHA-256'sını doğrular ve cihaz medya deposuna yazar (web: `sirdas-media` IndexedDB; mobil: AsyncStorage base64). Durumlar: `remote` → `ready` / `failed`; `retryAttachment` başarısız indirmeyi yeniler.
5. Web arayüzü: ataç düğmesi, dosya çipi + açıklama, görsel önizleme (blob URL), dosya kartı ve indirme; mobilde ekli mesaj `📎 ad · durum` etiketiyle görünür. Sunucu eki 30 gün sonra temizler (`ATTACHMENT_RETENTION_DAYS`); hesap silme ekleri ve yetkileri cascade siler. Ayrıntı: [`12-sifreli-ekler.md`](12-sifreli-ekler.md).

## 6. Sunucu ne görür, ne görmez?

| Görür | Görmez |
|---|---|
| E-posta, görünen ad, parola karması | Parola (açık) |
| Kullanıcı/cihaz kimlikleri, açık kimlik anahtarları, imzalı ve tek kullanımlık **açık** prekey'ler | Özel kimlik/prekey anahtarları |
| Push token'ı ve bildirim gönderim zamanı (Expo Push Service ile paylaşılır) | Push içeriği (genel başlık/gövde; yalnızca zarf kimliği) |
| Zarf gönderen/alıcı kullanıcı ve cihaz ID'leri | Mesaj düz metni |
| Zaman damgaları, şifreli metin uzunluğu | Eklerin içeriği (henüz ek yok) |
| Teslim/okundu zamanları | Mesaj konusu/başlığı yok |
| IP adresi (geliştirme günlüklerinde; üretimde politika belirlenmeli) | Cihazdaki oturum durumu |
| Teslim edilmemiş şifreli metin | Teslimden sonra şifreli metin (boşaltılır) |

**Sızıntı notu:** Şifreli metin uzunluğu ve zamanlama metadata'sı içerik hakkında ipucu verebilir. Sealed sender, doldurma (padding) ve trafik gizleme bu MVP'de yoktur.

## 7. Düşük seviyeli taşıma vs SDK relay adaptörü

SDK'nın üst seviye istemcisi (`createRelayClient` / `relay` adaptörü) şunları sağlar: çoklu cihaz fan-out ve Sesame senkronu, tekrar/retry aileleri, alıcı durum yönetimi, sender-key grupları, sealed sender, cihaz kaydı/bağlama akışları ve relay sözleşmesine uygun makbuz/teslim semantiği.

Bu MVP, SDK'nın **yerel** istemcisini (`createSignalProtocolClient`, relay adaptörü olmadan) ve düşük seviyeli `establishSession / encryptMessage / decryptMessage` API'lerini kullanır. Avantajı: kendi sunucumuz ve şeması üzerinde tam kontrol, hosted relay'e bağımlılık yok, tek cihazlı 1:1 için sade. Dezavantajı/riskleri:

- Grup (sender-key), sealed sender ve SDK retry protokolü **devre dışıdır**. 1:1 çoklu cihaz dağıtımı, gönderilen kopya senkronu ve cihaz bağlama bu MVP'de sunucu + `client-core` üzerinde kendimiz uyguladık (SDK'nın cihaz aktarımı v2 ilkellerini kullanarak); geçmiş aktarımı, QR eşleştirme ve grup senkronu yoktur.
- Özel mesaj kuyruğumuz yalnızca "teslim edilene kadar tekrar dene" düzeyindedir; karşı taraf çözemezse (ör. oturum bozuldu) SDK'nın retry_request mekanizması devrede değildir. Arayüz bir bildirim gösterir; kalıcı kurtarma otomatik değildir.
- Gelecekte OpenE2EE SDK sürüm yükseltmeleri, yeni protokol özelliklerini bu entegrasyon yoluyla otomatik getirmez; yükseltme notları okunmalı ve test edilmelidir.

**Karar:** Çoklu cihazın ilk sürümü kendi düşük seviyeli taşımamızla çalışıyor; gruplar ve daha zengin senkron (geçmiş aktarımı, retry, sealed sender) için ya OpenE2EE hosted relay'e ya da `SignalProtocolRelayServer` arayüzünü uygulayan kendi adaptörümüze geçilmelidir. Mevcut API/sunucu; auth, kişi profili, push kaydı, nesne depolama broker'ı ve ürün verileri için uygulama arka ucu olarak kalır.

## 8. Üretim mimarisi hedefi

| MVP | Üretim hedefi |
|---|---|
| SQLite (tek süreç) | PostgreSQL (birincil + replika, yedekler) |
| Tek Fastify süreci | Birden fazla API/WS örneği; Redis pub/sub ile zarf/makbuz fan-out |
| Bellekte WS biletleri | Redis'te kısa ömürlü biletler |
| Bellekte rate limit | Redis tabanlı dağıtık limit + WAF/DDoS koruması |
| Şifreli metin SQLite'ta | Aynı prensip; yedeklerde de şifreli metin, teslimden sonra silinmiş |
| — | Şifreli nesne deposu (S3/R2) + yetkilendirilmiş erişim broker'ı (ekler için) |
| — | Push kaydı (FCM/APNs token'ları) ve içeriksiz bildirim gönderimi |
| `localStorage` token'ları | Same-site `HttpOnly; Secure; SameSite` refresh çerezi + kısa ömürlü erişim token'ı (veya eşdeğer sıkı model) |
| Günlükler varsayılan pino | Yapılandırılmış log + kırmızıya boyama + merkezi izleme/alarm; içerik asla loglanmaz |

Sunucu durumsuz hale getirilmeden yatay ölçeklenemez: WebSocket bağlantıları sahibi olan örnek üzerinden iletilir; DB'ye yazma sonrası diğer örnekler Redis üzerinden tetiklenmelidir.

## 9. Mobil mimari (mevcut iskelet)

Ayrıntı ve test sonuçları: [`04-mobil.md`](04-mobil.md). Özet:

- `packages/client-core` çıkarıldı: `createApiClient`, `SignalSessionManager`, `bootstrapDevice`, `MessengerEngine` platformdan bağımsızdır. Web adaptörleri IndexedDB/localStorage/WebSocket; mobil adaptörleri platforma özel dosyalarla SQLCipher/SecureStore/AppState kullanır.
- Native'de `expoStore()` SDK deposu (SQLCipher) ve `expo-secure-store`; Expo Go değil **development build** gerekir. Web (Expo) çıktısı test için `indexedDbStore()` kullanır.
- Mobil uygulama geçmişi ilk iskelette AsyncStorage'da tutulur; üretim öncesi şifreli SQLite değerlendirilmelidir.
- **Doğrulanan:** Expo web çıktısı ile iki hesaplı uçtan uca test (kayıt, mesaj, tikler, yenileme sonrası devamlılık). **Doğrulanmayan:** native iOS/Android build, SQLCipher deposunun cihazda açılması, push.
- Sıradaki işler: native smoke test, push (içeriksiz sinyal + cihazda çözme), SQLite geçmiş, cihaz bağlama, mağaza paketleme.

## 10. Test stratejisi

| Katman | Araç / kapsam |
|---|---|
| Sunucu birim/API | `node:test` + `app.inject`/gerçek HTTP; auth, cihaz, prekey tüketimi, idempotentlik, makbuzlar, yetkisiz erişim |
| Protokol entegrasyonu | Gerçek SDK + bellek deposu; iki kullanıcı, gerçek PQXDH + Double Ratchet, WebSocket itmesi, teslim/okundu, DB'de düz metin yok |
| Tarayıcı E2E | `playwright-core` + Chrome; iki izole context; gerçek IndexedDB; ağ isteklerinde düz metin yok; yenileme; mobil görünüm |
| Mobil E2E (Expo web) | `e2e/mobile-web-test.mjs`; aynı senaryo mobil istemci kodu ve AsyncStorage ile; 390×844 viewport; 3/3 şifreli istek |
| Push | `push.test.ts`: fake sağlayıcı ile çevrimdışı/çevrimiçi token teslimi, token yaşam döngüsü, Expo yükünün içeriksizliği, hata sayımı |
| Prekey | `prekey.test.ts`: durum/ekleme uç noktaları, mükerrer ID, tüketim; gerçek SDK ile havuz tükenmesi → otomatik yenileme → yeni prekey'lerle şifreli mesajın çözülmesi |
| Hesap silme | `account-delete.test.ts`: yetki/parola, kapsamlı veri temizliği, diğer kullanıcının korunması, WebSocket `account_deleted`, token geçersizliği; web + mobil E2E'de arayüz akışı |
| Şifre sıfırlama | `password-reset.test.ts`: e-posta varlığını sızdırmama, bağlantı/token, expiry, tek kullanım, yeni talebin eskiyi iptali, refresh oturumlarının iptali; web E2E'de tam akış |
| E-posta doğrulama | `email-verification.test.ts`: doğrulama zorunluyken kayıt/giriş/erişim kuralları, e-posta içeriği ve HTML kaçışı, geçersiz/süresi dolmuş/tekrar kullanılan token, yeniden gönderimin eskiyi iptali, genel yanıtlar, varsayılan geliştirme davranışı; web E2E'de tam akış |
| Çoklu cihaz | `unit.test.ts` + `push.test.ts`: cihaz ekleme/kaldırma, cihaz başına zarf/push token'ı, cihaz token'ı bağlama, çıkışın yalnızca o cihazı silmesi. `device-link.test.ts`: bağlama isteği sahipliği, yetkisiz/anahtarsız onayın reddi, paket tek kullanımı, süre dolumu, istek değiştirme. `e2e/multi-device-test.mjs`: bağlama kodu, iki cihaza dağıtım, gönderilen kopya, uzaktan kaldırma, kaldırılan cihazın 401/409 alması |
| Güvenlik numarası | `safety-number.test.ts`: gerçek SDK kimlikleriyle iki tarafta aynı 60 haneli numara/emoji/QR, doğrulama kalıcılığı ve kaldırma, kimlik değişince numaranın değişmesi + doğrulamanın düşmesi + uyarının işaretlenmesi, yeni numaranın doğrulanması. `e2e/security-number-test.mjs`: iki tarayıcıda aynı numara, doğrulama, yenileme sonrası kalıcılık, sunucuda kimlik değişimi → otomatik uyarı bandı → yeni numaranın doğrulanması |
| Şifreli ekler | `attachments.test.ts`: yükleme/SHA-256, sahiplik, yetkisiz indirmenin 404'ü, başkasının ekinin kullanılamaması (403), mesajla indirme yetkisi, çoklu alıcı, biçim hataları, hesap silme cascade, süre dolan eklerin temizliği. `e2e/attachments-test.mjs`: PNG önizleme + birebir indirme, metin dosyası indirme, ağda düz metin/dosya adı yok, AES-GCM etiketi boyutu |
| Eksik | Native iOS/Android cihaz testleri, push tesliminin cihazda doğrulanması, yük/kaos testi, çoklu sekme yarışı, düşük ağ/gecikme, Postgres, dış güvenlik denetimi |

Komutlar: `npm test`, `npm run test:e2e`, `npm run test:e2e:mobile`, `npm run test:e2e:reset`, `npm run test:e2e:verify`, `npm run test:e2e:multi`, `npm run test:e2e:security`, `npm run test:e2e:media`, `npm run typecheck`, `npm run build`.

## 11. Bilinen teknik borçlar

1. Native iOS/Android build ve SQLCipher deposu cihazda doğrulanmadı; bu ortamda Java/Android SDK/macOS yoktu.
2. Mobil uygulama geçmişi AsyncStorage'da düz metin; üretim öncesi şifreli SQLite değerlendirilmeli.
3. Çoklu sekme aynı SDK deposunu açabilir; lider sekme kilidi yok.
4. Tek kullanımlık prekey havuzu otomatik tamamlanıyor; imzalı EC prekey ve son çare KEM anahtarının periyodik rotasyonu henüz yok. Yenileme yüklemesi başarısız olursa aynı paket kuyruğa alınıp tekrar denenmiyor.
5. Karşı tarafın kimlik değişiminde web'de güvenlik numarası değişti uyarısı gösterilir, eski doğrulama düşer ve yeni kimlik kabul edilir (TOFU + belirgin uyarı). Sert gönderim engeli, QR ile doğrulama, doğrulamanın cihazlar arası senkronu, sohbet listesi rozeti ve periyodik kimlik denetimi yoktur.
6. Çözülemeyen zarf kuyrukta kalır ve her yeniden bağlanmada tekrar denenir; SDK retry protokolü kullanılmıyor.
7. Teslim/okundu makbuzu sunucu metadata'sıdır; E2EE makbuz değildir (sunucu kime ne zaman okunduğunu bilir).
8. Web'de token `localStorage`'da; XSS durumunda oturum ele geçirilebilir. CSP ve güvenilir bağımlılık zinciri zorunlu.
9. Sunucu test kapsamı sınırlı; Postgres'e geçiş ve yük testleri yapılmadı.
10. Web paketi büyük (~1,29 MB, 359 KB gzip; ML-KEM ve SDK nedeniyle); mobil web paketi ~2,1 MB. Kod bölme/gecikmeli yükleme değerlendirilmeli.
11. Native depo silme, SDK 16.0.0'ın dosya/kasa adlarına bağlı; SDK yükseltmesinde test edilmeli.
12. Gerçek Postgres, Redis ve nesne deposu entegrasyonu yoktur; push sağlayıcısı şimdilik Expo Push Service'e bağlıdır.
13. Push gönderimi mesaj isteği içinde beklenir; outbox/kuyruk, Expo receipt takibi ve `DeviceNotRegistered` token temizliği yoktur.
14. Push yalnızca WebSocket bağlantısı yoksa gönderilir; bağlantı açık ama uygulama arka plandaysa bildirim gitmez. Native push teslimi cihazda doğrulanmadı.
15. Telefon doğrulaması yoktur. Şifre ve e-posta doğrulama e-postaları istek içinde gönderilir; SMTP teslimi, SPF/DKIM/DMARC, kuyruk/yeniden deneme ve alıcı başına gönderim kotası yoktur. Erişim token'ları sıfırlama sonrası 15 dakikaya kadar geçerli kalabilir (refresh'ler iptal edilir).
16. E-posta doğrulama geliştirmede varsayılan kapalıdır; üretimde varsayılan açıktır. Doğrulanmamış hesaplar için temizlik/hatırlatma akışı, e-posta değiştirme akışı ve mobil derin bağlantı yoktur.
17. Çoklu cihaz: yeni cihaz eski mesaj geçmişini devralmaz; yalnızca bağlandıktan sonraki mesajları ve canlı gönderilen kopyaları görür. QR kamera ile eşleştirme, mobil onay/cihaz yönetimi, uzaktan yerel veri silme ve cihaz başına prekey rotasyonu yoktur. Kaldırılan cihaz çevrimdışıysa yerel geçmişi kendiliğinden silinmez.
18. Güvenlik numarası doğrulaması cihaz başına yereldir; diğer cihazlara senkron edilmez ve sunucuda tutulmaz. QR kod görüntüleme/kamera taraması, sohbet listesi rozeti ve mobil güvenlik ekranı yoktur. Kimlik değişiminde mesajlaşma sert biçimde engellenmez: yeni kimlik kabul edilir, kullanıcıya uyarı gösterilir ve doğrulama düşer (TOFU + belirgin uyarı). Değişiklik yalnızca bir sonraki gönderim, gelen mesaj hatası veya güvenlik ekranı açılışında algılanır; periyodik denetim yoktur.
19. Şifreli ekler: web'de gönderim/önizleme/indirme var; mobilde yalnızca etiket, gönderme/indirme arayüzü yok ve medya AsyncStorage/base64 ile sınırlı. Dosya sınırı 16 MB, sunucu saklama 30 gün; parçalı yükleme, ilerleme, thumbnail, EXIF temizliği, içerik taraması, nesne deposu, yetki kaldırma ve kullanıcı kotası yoktur. Büyük dosyalar istek başına bellekte işlenir.
