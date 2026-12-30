# Çoklu cihaz: bağlama, dağıtım, senkron ve cihaz yönetimi

> **Durum:** Çoklu cihazın ilk sürümü çalışıyor: aynı hesap en fazla **5 cihazda** (1 birincil + 4 bağlı) açılabilir; yeni cihaz, mevcut cihazda onaylanan **kopyala-yapıştır bağlantı koduyla** eklenir; gelen mesajlar alıcının tüm cihazlarına ayrı şifreli zarflarla dağıtılır; gönderilen mesajların kopyası kullanıcının diğer cihazlarına şifreli olarak iletilir; web'de cihaz listesi ve uzaktan kaldırma vardır. **25/25 sunucu testi** ve gerçek Chrome'da **çoklu cihaz E2E'si** geçti (web + web; native cihazda doğrulanmadı). Bilinen sınır: yeni cihaz **eski mesaj geçmişini devralmaz**; yalnızca bağlandıktan sonraki mesajları ve anlık gönderilen kopyaları görür. QR kamera ile eşleştirme, mobilde onay ekranı ve native doğrulama henüz yoktur.

## 1. Cihaz modeli

| Kavram | Açıklama |
|---|---|
| Sunucu cihaz numarası | Kullanıcı başına **1–5**. 1 birincil, 2–5 bağlı cihaz. Numaralar yeniden kullanılmaz (silinen cihazın numarası yeni cihaza verilmez; `max + 1`). |
| Hesap kimliği (ACI) | Kullanıcının uzun ömürlü Sinyal kimlik anahtarları. Bağlı cihazlar bu kimliği **paylaşır**; bu nedenle gönderen cihaz, alıcının cihaz kimliğini güvenilir kabul edebilir. |
| Cihaz prekey'leri | Her cihaz kendi **registrationId**, imzalı EC prekey, son çare ML-KEM prekey'i ve tek kullanımlık EC/KEM havuzunu üretir. |
| Sinyal oturumları | Her **(kullanıcı, cihaz)** çifti için ayrı Double Ratchet oturumu tutulur. Bir cihazın oturumu diğerini etkilemez. |
| Cihaz bağlılığı | `devices.device_id`; erişim token'ında `did`, refresh token'da `device_id`, isteklerde `X-Sirdas-Device` başlığı. |
| Envelope tekilliği | `(sender_user_id, sender_device_id, client_message_id, recipient_user_id, recipient_device_id)`. Aynı mesaj her alıcı cihazına ayrı zarf olarak gider. |

Her fiziksel tarayıcı/uygulama kendi yerel Sinyal deposunu (web: IndexedDB; mobil: SQLCipher) ve kendi cihaz numarasını taşır. Aynı tarayıcıda ikinci hesaba giriş yapmak önceki hesabın yerel durumunu temizler (cihaz numarası dahil); diğer cihazlardaki hesaplar etkilenmez.

## 2. Yeni cihaz bağlama (linking)

Bağlı cihazlar SDK gereği hesap kimliğini (ACI) içe aktarmadan Sinyal istemcisini açamaz. Bu aktarım, SDK'nın cihaz aktarımı v2 ilkelleriyle **uçtan uca şifreli** yapılır; sunucu gizli anahtarları, bağlantı kodunu veya aktarım gizli anahtarını göremez.

### Akış

1. Kullanıcı yeni tarayıcıda e-posta/şifresiyle giriş yapar. Sunucu yeni bir cihaz satırı (`device_id = 2…5`, anahtarsız) oluşturur. Bootstrap, bu cihaz için yerel hesap kimliği olmadığını görür ve **bağlama ekranını** açar.
2. Yeni cihaz `prepareNewDeviceTransfer` ile geçici bir ECDH anahtar çifti (`publicKey`, `privateKey`) ve 32 baytlık **eşleme sırrı** üretir. Bağlantı kodu şu biçimdedir:
   `SIRDAS-LINK:v1:<requestId>:<qrYükü>`
   `qrYükü` = `{ publicKey, version: 2, secret, timestamp }` (SDK'nın QR içeriği). `secret` ve `privateKey` yalnızca yeni cihazın belleğinde kalır.
3. Yeni cihaz sunucuya yalnızca `requestId` ve `publicKey` kaydeder (`POST /api/devices/link/requests`). İstek **5 dakika** geçerlidir; aynı cihazın yeni isteği öncekini siler.
4. Kullanıcı bağlantı kodunu **mevcut (bağlı) cihazın** `Cihazlar → + Yeni cihaz bağla` alanına kopyalar. Bu aktarım uygulama dışı (kopyala-yapıştır / ileride QR) bir kanaldır.
5. Mevcut cihaz kodu çözer, `verifyTransferQRCode` ile sürüm/zaman damgası/sır boyutunu doğrular, isteği sunucudan okur ve `publicKey` eşleşmesini kontrol eder. Kendi geçici ECDH anahtarını üretir ve `deriveTransferKeys` (HKDF) ile şunları bağlar: `secret`, **eski cihazın** ve **yeni cihazın** geçici açık anahtarları, protokol sürümü. Böylece araya giren sunucu yeni cihazın açık anahtarını değiştiremez.
6. Eski cihaz hesap kimliğini dışa aktarır (`createDeviceBackup`; yalnızca ACI `dhKey` + `signingKey`), AES-256-GCM ile şifreler, paket üzerine HMAC-SHA256 (`authenticateTransferPacket`) ekler ve paketi sunucuya bırakır (`POST /api/devices/link/requests/:id/packet`). Paket **tek sefer** yazılabilir.
7. Yeni cihaz paketi alır (`GET /api/devices/link/requests/:id`; 1,5 sn'de bir yoklar), `verifyTransferPacket` + `decryptBackup` ile doğrular/çözer. Paketteki kimlik anahtarlarını yerel depoya yazar, **cihaza özel yeni bir registrationId** üretir ve yeni prekey paketini oluşturup yükler (`PUT /api/devices/me/keys`). Ardından refresh token'ı bu cihaza bağlar.
8. Yeni cihaz kendi bağlama isteğini siler; bağlama ekranını kapatıp normal sohbet ekranına geçer.

Bağlantı kodu, hesap kimliğini aktarma yetkisi taşır. Kod 5 dakikada geçersiz olur ve tek kullanımlıktır; ancak ele geçirilirse **bağlı bir cihazın onayı** olmadan çalışmaz (sunucu bağlı bir cihazın onayını şart koşar). Kullanıcı tanımadığı bir kod onaylamamalıdır.

### Neden bu kadar? (SDK kısıtı)

OpenE2EE SDK 16.0.0, `deviceId` 2–5 için “linked device” kabul eder ve **hesap kimliğinin depoda hazır olmasını** zorunlu kılar. Cihaz başına bağımsız kimlik anahtarıyla (deviceId=1 gibi) çoklu cihaz denemesi, SDK'nın kendi cihazına oturum kurmayı reddetmesi ve karşı cihazda kimlik doğrulama hatasıyla sonuçlandı. Bu nedenle hesap kimliği paylaşımı + cihaza özel prekey/oturum modeli uygulandı. Cihazlar arası şifreli kopya (sync) ve alıcı cihaz başına zarflama, SDK relay adaptörü kullanılmadan **bizim sunucu + istemci çekirdeğimizde** yapılır.

## 3. Mesaj dağıtımı ve senkron

### Alıcıya dağıtım

- Gönderen, alıcının `GET /api/users/:id/devices` listesinden anahtarı yüklü tüm cihazları alır ve **her cihaz için ayrı Sinyal oturumu** kurar/şifreler.
- Her cihaz için ayrı `POST /api/messages` (aynı `clientMessageId`, farklı `recipientDeviceId`) gönderilir. Sunucu bunları ayrı zarflar olarak kuyruklar; biri teslim edilse bile diğeri bekler.
- Bir cihazın anahtarı yoksa/şifreleme hatası olursa diğer cihazlara teslim devam eder; en az bir cihaza ulaşan mesaj “gönderildi” sayılır. Hiçbir cihaza ulaşamazsa hata bildirilir.
- Çevrimdışı cihaza içeriksiz push yalnızca o cihazın token'ına gider. Alıcının başka bir cihazı çevrimiçiyse o cihaza WS ile teslim edilir; push kararı cihaz bazındadır.
- Makbuzlar `clientMessageId` ile eşlenir: herhangi bir cihaz teslim/okundu bildirdiğinde gönderenin tüm cihazları aynı durumu görür (tek/çift tik). Sunucu makbuzu hangi cihazın gönderdiğini ayrıca saklamaz.

### Gönderilen kopya (own-device sync)

- Gönderen cihaz, mesajı alıcıya ilettikten sonra **kendi diğer cihazlarını** listeler ve her biri için ayrı bir Sinyal oturumu kurup aynı `clientMessageId` ile şifreli bir kopya gönderir (`recipientUserId = kendi kullanıcı id'si`).
- Kopyanın düz metni, gönderenin diğer cihazlarında **giden mesaj** olarak görünmesi için iç çerçeve kullanır:
  `sirdas-frame:v1:{"t":"text","b":"..."}` (normal mesaj), `sirdas-frame:v1:{"t":"sync","p":"<alıcı kullanıcı id>","b":"..."}` (gönderilen kopya).
  Sunucu bu çerçeveyi hiç görmez; eski istemcilerden kalan çerçevesiz düz metinler metin sayılır.
- Kopya en iyi çabadır; başarısız olursa asıl teslim ve gönderenin kendi görünümü etkilenmez. Kopyalar push tetiklemez.
- Kopyalar da makbuzlardan yararlanır: karşı taraf okuyunca diğer cihazdaki kopya da okundu durumuna geçer (aynı `clientMessageId`).

### Kapsam dışı: geçmiş aktarımı

Bağlama yalnızca **hesap kimliğini** aktarır; mevcut sohbet geçmişi, Sinyal oturumları ve eski mesajlar yeni cihaza taşınmaz (SDK'nın cihaz aktarımı da yalnızca kimliği aktarır). Yeni cihaz, bağlandıktan sonra gönderilen/alinan mesajları ve o andan sonraki gönderim kopyalarını görür. Eski cihazda kalan geçmiş cihazda kalır. Gelecekte şifreli geçmiş yedeği/aktarımı ayrı bir özellik olarak ele alınmalıdır.

## 4. Token ve oturum modeli

- **Erişim token'ı (JWT):** `sub = userId`, `did = deviceId` (cihaza bağlandıktan sonra, 15 dk). Cihaza bağlı uç noktalar `did` talebini esas alır; `X-Sirdas-Device` başlığı yalnızca bağlama/ilk kurulum penceresinde (token'da `did` yokken) kullanılır.
- **Refresh token:** `refresh_tokens.device_id` ile cihaza bağlanır. Cihaz kaldırılınca o cihazın refresh token'ları iptal edilir; refresh yalnızca aynı cihaz başlığıyla ve cihaz etkinse çalışır.
- **Cihaz kaydı sonrası bağlama:** yeni cihaz önce `POST /api/auth/refresh` ile token'ları cihaza bağlar (access `did`, refresh `device_id`). Bağlama tamamlandığında son refresh yeni cihazı bağlar.
- **Çıkış:** yalnızca o cihazı kaldırır (cihaz satırı, prekey'ler, push token'ı, refresh token'ları); diğer cihazlar çalışmaya devam eder.
- **Uzaktan kaldırma:** cihaz satırı silinir, bekleyen zarfları silinir, refresh token'ları iptal edilir, o cihazın açık WebSocket'lerine `device_replaced` + `4001 DEVICE_REMOVED` gider. Kaldırılan cihazın erişim token'ı cihaza bağlıysa uç noktalarda `409 DEVICE_REPLACED` alır. Cihaz kendi kendini bu uç noktayla kaldıramaz (`400 CANNOT_REMOVE_CURRENT_DEVICE`); kendi çıkışı için `logout` kullanılır.
- **Limit:** kullanıcı başına en fazla 5 cihaz (`409 DEVICE_LIMIT`). Bağlama yarıda kalan, anahtarı yüklenmemiş cihaz satırları 15 dakika sonra yeni cihaz kaydı sırasında temizlenir; istekler 5 dakikada düşer.

## 5. API özeti

| Yöntem | Yol | Yetki | Görev |
|---|---|---|---|
| `POST` | `/api/devices/register` | Bearer (+ silinmiş cihaz token'ı reddedilir) | Yeni cihaz numarası (2–5) ekle; eski cihazlara dokunma |
| `GET` | `/api/devices/me` | Bearer | Bu istemcinin cihazı + `boundDeviceId` (bootstrap için) |
| `GET` | `/api/devices` | Bearer | Kendi cihazların listesi + `currentDeviceId` |
| `DELETE` | `/api/devices/:deviceId` | Bearer + geçerli cihaz | Başka bir cihazı kaldır; WS kapat, token iptal, zarfları sil |
| `GET` | `/api/users/:userId/devices` | Bearer | Alıcının anahtarı yüklü cihazları (dağıtım için) |
| `GET` | `/api/users/:userId/devices/:deviceId/bundle` | Bearer | Cihaza özel prekey paketi (tek kullanımlık prekey tüketir) |
| `POST` | `/api/devices/me/keys` | Bearer + cihaz | Cihazın kimlik/prekey paketini bütünüyle yükle (önceki prekey'ler bu cihaz için temizlenir) |
| `GET/POST` | `/api/devices/me/prekeys`, `/one-time-prekeys` | Bearer + cihaz | Cihaz başına prekey durumu/ekleme |
| `POST/DELETE` | `/api/devices/me/push-token` | Bearer + cihaz | Cihaz başına push token'ı |
| `POST/GET/DELETE` | `/api/devices/link/requests[/:id[/packet]]` | Bearer + cihaz | Bağlama isteği oluştur/oku/onayla(sil); paket yalnızca aynı kullanıcının bağlı ve farklı bir cihazı tarafından yazılabilir |
| `POST` | `/api/messages` | Bearer + cihaz | Cihaz başına zarf; kendi diğer cihazına kopya serbest, aynı cihaza kendi mesajı yasak |
| `GET` | `/api/messages/pending` | Bearer + cihaz | Yalnızca bu cihazın bekleyen zarfları |
| `POST` | `/api/ws-ticket` | Bearer + cihaz | Bu cihaza özel kısa ömürlü WS bileti |

## 6. Arayüz

- **Web:** kişi listesi altbilgisinde **Cihazlar** → modal: kendi cihazı “Bu cihaz” rozetiyle, platform/numara/eklenme tarihi; diğer cihazlarda iki adımlı **Kaldır** (Vazgeç/Kaldır); **+ Yeni cihaz bağla** alanına yeni cihazın bağlantı kodu yapıştırılır → “Cihazı bağla”. Bağlanan cihaz listede hemen görünür.
- **Web bağlama ekranı:** girişten sonra bağlı cihazda doğrulama paneli değil, “Bu cihazı hesabınıza bağlayın” ekranı; bağlantı kodu kopyalanabilir, “Diğer cihazdan onay bekleniyor…” durumu, **Yeni kod oluştur**, **Vazgeç**.
- **Mobil:** aynı bağlama ekranı vardır (kod gösterilir ve onay beklenir); onay akışı şimdilik yalnızca web'de vardır. Mobilde cihaz yönetimi listesi/kaldırma henüz yoktur. Native derleme doğrulanmadı.

## 7. Testler ve kanıt

### Sunucu testleri

- `unit.test.ts`: cihaz 1’in ilk cihaz olduğu, ikinci cihazın 2 numarasını aldığı, cihaz 1’in anahtar/zarfının korunduğu, ikinci cihaza ayrı zarf kuyruklandığı, cihaz 2’nin kendi kendini kaldıramadığı, cihaz 1’in cihaz 2’yi kaldırabildiği, cihaz 2 zarflarının silindiği ve cihaz 1’in etkilenmediği.
- `push.test.ts`: cihaz başına push token'ı, yeni cihazın eski token'a dokunmaması, cihaz kaldırılınca yalnızca o token'ın silinmesi; cihaza bağlı oturum çıkışının yalnızca o cihazı ve token'ını temizlemesi.
- `device-link.test.ts`: bağlama isteğinin yalnızca aynı kullanıcı tarafından okunabildiği, başka kullanıcının göremediği/onaylayamadığı, anahtarsız cihazların onaylayamadığı (`DEVICE_NOT_LINKED`), paketin tek sefer yazılabildiği (`LINK_ALREADY_COMPLETED`), yeni cihazın paketi okuyabildiği, biçim doğrulaması, silme; isteğin süresi dolunca reddedildiği ve yeni isteğin öncekini değiştirdiği.

### Çoklu cihaz tarayıcı E2E'si (`e2e/multi-device-test.mjs`)

API temiz veritabanıyla, `EMAIL_DEV_OUTBOX=true`, `APP_PUBLIC_URL=http://127.0.0.1:4173` ile çalışır. Chrome'da üç izole bağlam kullanılır: Alice cihaz 1, Alice cihaz 2 (aynı hesap), Bob.

1. Alice 1. cihazda kaydolur; Bob kaydolur.
2. Alice 2. tarayıcıda giriş yapar → bağlama ekranı ve `SIRDAS-LINK:v1:` kodu. Alice 1. cihazda **Cihazlar → + Yeni cihaz bağla** kodu onaylar → cihaz listesi 2'ye çıkar. Alice 2. cihaz otomatik açılır. İki cihazın `localStorage` cihaz numaraları farklıdır (1 ve 2); `/api/devices` iki cihaz ve doğru `currentDeviceId` döner.
3. Alice 2. cihazdan Bob'a mesaj → Bob alır; Alice 1. cihazda aynı mesaj **giden kopya** olarak görünür.
4. Bob yanıtlar → Alice'in **iki cihazı da** alır. Alice 1. cihazdan gönderim → Bob alır, Alice 2. cihazda giden kopya oluşur. Bob'un ikinci yanıtı yine iki cihaza gider.
5. Alice 1. cihazda **Cihazlar** → diğer cihazı Kaldır → listede tek cihaz kalır. Alice 2. cihazda “Bu cihaz hesabınızdan kaldırıldı.” oturum sonu ekranı çıkar; kaldırılan cihazın refresh token'ı 401, `pending` çağrısı 409 `DEVICE_REPLACED` döner.
6. Alice 1. cihaz çalışmaya devam eder ve Bob'a yeni mesaj gönderir. 9 mesaj isteğinin hiçbirinde düz metin yoktur; konsol hatası yoktur.

Kanıt: [`multi-device-e2e-evidence.json`](multi-device-e2e-evidence.json); ekran görüntüleri: [`screenshots/15-cihazlar.png`](screenshots/15-cihazlar.png), [`screenshots/16-cihazlar-tek.png`](screenshots/16-cihazlar-tek.png), [`screenshots/17-cihaz-kaldirildi.png`](screenshots/17-cihaz-kaldirildi.png).

### Çalıştırma

```powershell
# Temiz veritabanı ve API (EMAIL_DEV_OUTBOX=true, APP_PUBLIC_URL=http://127.0.0.1:4173)
npm run start:server

# Ayrı terminalde
npm run test:e2e:multi
```

## 8. Bilinen sınırlar ve kalan işler

- **Geçmiş aktarımı yok:** yeni cihaz eski mesajları, eski oturumları ve eski medyayı devralmaz. Şifreli geçmiş yedeği/aktarımı ayrı bir tasarım gerektirir.
- **QR kamera ile eşleştirme yok:** bağlantı kodu panoya kopyalanır/yapıştırılır. QR tarama, mobilde onay ekranı ve mobil cihaz yönetimi eklenmelidir.
- **Native doğrulama yok:** cihaz bağlama SQLCipher/SecureStore ile fiziksel cihazda test edilmedi; yalnızca Expo web ve web tarayıcı doğrulandı.
- **Kaldırılan cihazın yerel verisi:** sunucu erişimi kesilir ve WS kapatılır; ancak cihaz çevrimdışıysa yerel geçmiş/anahtarlar kendiliğinden silinmez. Uzaktan yerel silme (remote wipe) yoktur; kullanıcı o cihazda çıkış yapmalıdır.
- **Cihaz başına aynı anda tek sekme/örnek:** yerel Sinyal deposu tek örnektir; aynı tarayıcıda iki sekme aynı cihazı paylaşır.
- **Güvenlik numarası / kimlik değişimi uyarısı:** Web'de 60 haneli güvenlik numarası doğrulaması ve kimlik değişimi uyarısı eklendi ([`11-guvenlik-numarasi.md`](11-guvenlik-numarasi.md)). Doğrulama cihaz başına yereldir (bağlı cihazlara senkron edilmez); QR tarama ve mobil güvenlik ekranı yoktur.
- **Push:** cihaz başına token ve cihaz bazlı gönderim vardır; native teslim, receipt takibi ve token temizliği doğrulanmadı.
- **Gruplar yok:** çoklu cihaz dağıtımı 1:1 konuşmalar içindir; grup/sender-key desteği yoktur.
- **Cihaz adları:** tarayıcı türünden türetilir; kullanıcı tarafından yeniden adlandırılamaz. Aynı tarayıcı türündeki cihazlar listede numaralarıyla ayrılır.
- **Limit ve temizlik:** en fazla 5 cihaz; bağlama istekleri 5 dakika; yarıda kalan cihaz satırları yeni kayıtta 15 dakikadan sonra temizlenir. Askıda kalan eski istekler için ek bir zamanlanmış temizlik yoktur.
- **Bağlantı kodu güvenliği:** 256 bit `secret` + ECDH; kod yalnızca yetkili taraflar arasında (kopyala-yapıştır) taşınmalıdır. Ekran görüntüsü/omuz sörfingi riski kullanıcı eğitimi ve kısa TTL ile azaltılır; QR tarama ileride daha güvenli bir UX sağlar.
