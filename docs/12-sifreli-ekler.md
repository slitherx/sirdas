# Şifreli medya ve dosya ekleri

> **Durum:** Şifreli ek gönderimi, alıcıda otomatik indirme/çözme, görsel önizleme ve dosya indirme **web'de** çalışıyor. Sunucu yalnızca opak şifreli blob'u, boyutunu, SHA-256'sını ve yetki kayıtlarını görür. **29/29 sunucu testi** ve gerçek Chrome **şifreli ek E2E'si** geçti; bkz. §7. Mobil istemci ekli mesajları alır, çözer ve cihazda saklar; mobilde dosya seçme/önizleme/indirme arayüzü henüz yoktur. Native cihaz doğrulanmadı.

## 1. Tasarım özeti

- **Uçtan uca şifreleme:** Dosya baytları **cihazda** rastgele 256 bit anahtar ve 96 bit nonce ile **AES-256-GCM** kullanılarak şifrelenir (`@noble/ciphers`). Anahtar, nonce, dosya adı, MIME türü, düz metin boyutu ve düz metin SHA-256'sı yalnızca **uçtan uca şifreli mesaj çerçevesinde** taşınır.
- **Sunucunun gördüğü:** Opak şifreli blob, şifreli metin boyutu, şifreli metnin SHA-256'sı, yükleyen kullanıcı, oluşturma zamanı, ek kimliği (`attachmentId`) ve hangi alıcı kullanıcıya indirme yetkisi verildiği. Dosya adı/MIME/içerik sunucuya gitmez.
- **Yetkilendirme:** Ek önce yüklenir (`POST /api/attachments`), sonra mesaj gönderilirken `attachmentId` bildirilir. Sunucu ekin sahibinin gönderen olduğunu doğrular ve **alıcı kullanıcıya** (tüm cihazlarına) indirme yetkisi yazar. Alıcının cihazları eki ancak bu yetkiyle indirebilir. Yetkisiz kullanıcılar için ek varlığı sızdırılmaz (404).
- **Bütünlük:** AES-GCM kimlik doğrulaması şifreli metni korur; çözülen düz metnin SHA-256'sı mesajdaki özetle karşılaştırılır. Aktarımda bozulma/yanlış anahtar sessizce kabul edilmez.
- **Boyut:** En fazla **16 MB** (paylaşılan `MAX_ATTACHMENT_BYTES`). Sunucu ham `application/octet-stream` gövdesini bu sınırla kabul eder; boş dosya reddedilir.
- **Saklama:** Şifreli blob'lar SQLite `attachments` tablosunda tutulur; varsayılan **30 gün** sonra temizlik göreviyle silinir (`ATTACHMENT_RETENTION_DAYS`). Alıcı eki indirip cihazına kaydettikten sonra sunucudaki kopya süre sonunda silinir.

## 2. Mesaj çerçevesi

Düz metin, Sinyal oturumuyla şifrelenmeden önce şu iç çerçeveye sarılır (`sirdas-frame:v1:`):

```json
{
  "t": "attachment",
  "a": { "i": "<attachmentId>", "k": "<base64url AES-256 anahtarı>", "n": "<base64url 12B nonce>",
         "nm": "dosya.png", "mt": "image/png", "sz": 13716, "h": "<64 hex düz metin SHA-256>" },
  "b": "isteğe bağlı açıklama"
}
```

Kullanıcının diğer cihazlarına giden kopyada `t: "sync-attachment"` ve `p: "<alıcı kullanıcı id>"` bulunur. Eski istemcilerden kalan çerçevesiz düz metin mesajları metin sayılmaya devam eder; bilinmeyen/bozuk ek çerçeveleri çözülemez mesaj olarak bildirilir.

## 3. Sunucu

### Veritabanı

```sql
attachments(id PK, owner_user_id FK→users CASCADE, ciphertext BLOB, ciphertext_size,
            ciphertext_sha256, created_at)
attachment_grants(attachment_id FK→attachments CASCADE,
                  recipient_user_id FK→users CASCADE, created_at, PRIMARY KEY(attachment_id, recipient_user_id))
```

- `GET /api/messages/pending` listesi değişmedi; ek üst verisi yalnızca şifreli mesajın içindedir.
- Mesaj gönderimi (`POST /api/messages`) isteğe bağlı `attachmentId` alır. Ek sahibi gönderen değilse `403 ATTACHMENT_NOT_OWNED`; ek yoksa `404 ATTACHMENT_NOT_FOUND`. Başarılı gönderimde alıcı kullanıcıya indirme yetkisi yazılır (idempotent). Aynı ek birden fazla mesajda/alıcıda kullanılabilir.
- Hesap silindiğinde kullanıcının sahip olduğu ekler ve tüm yetki kayıtları `ON DELETE CASCADE` ile silinir.
- Temizlik: `cleanupExpired(envelopeRetentionDays, attachmentRetentionDays)` ekleri ayrı eşikle siler; silinen ekin yetkileri cascade gider.

### Uç noktalar

| Yöntem | Yol | Gövde | Yanıt |
|---|---|---|---|
| `POST` | `/api/attachments` | ham `application/octet-stream` (≤ 16 MB) | `201 { attachment: { id, sizeBytes, sha256, createdAt } }` |
| `GET` | `/api/attachments/:id` | — | `application/octet-stream` + `X-Content-SHA256`; sahip veya yetkili alıcı; aksi hâlde `404` |

Yükleme hız sınırı dakikada 30, indirme dakikada 120 istektir. Yetkisiz indirme ile olmayan ek aynı 404'ü döner.

## 4. İstemci

### Gönderim (`MessengerEngine.sendAttachment`)

1. Dosya doğrulanır (boş değil, ≤ 16 MB); ad/MIME temizlenir (yol ayırıcı/control karakterler `_`, ad ≤ 120 karakter, MIME `tür/alt-tür` değilse `application/octet-stream`).
2. Rastgele anahtar + nonce üretilir, AES-256-GCM ile şifrelenir; düz metnin SHA-256'sı hesaplanır.
3. Şifreli blob `POST /api/attachments` ile yüklenir.
4. Yerel mesaj oluşturulur (`attachment.state: 'ready'`, anahtar/nonce cihazda); düz metin cihaz medya deposuna yazılır.
5. Mesaj, alıcının her cihazına `attachment` çerçevesiyle ve `attachmentId` ile gönderilir; kullanıcının diğer cihazlarına `sync-attachment` kopyası gider.
6. Mesaj gönderilemezse `failed` durumunda kalır; **Tekrar gönder** aynı ek kimliği ve çerçeveyle yeniden dener.

### Alma (`processIncoming` + `hydrateAttachment`)

1. Ek çerçevesi çözülür; mesaj `attachment.state: 'remote'` ile kaydedilir ve hemen yayınlanır.
2. Arka planda `GET /api/attachments/:id` indirilir, AES-GCM ile çözülür, düz metin SHA-256'sı doğrulanır.
3. Başarıda baytlar cihaz medya deposuna yazılır, `state: 'ready'` olur. Hata/çevrimdışılıkta `state: 'failed'`; arayüz **Yeniden dene** sunar (`retryAttachment`).
4. Uygulama açılışında/bağlantı sonrası `state: 'remote'` kalan ekler yeniden indirilmeye çalışılır.
5. Kendi diğer cihazından gelen `sync-attachment` kopyası da aynı yolla indirilir.

### Yerel depolar

- **Web:** şifresi çözülmüş baytlar `sirdas-media` IndexedDB'sinde (`blobs` store, ArrayBuffer) tutulur. Çıkış/hesap silme/cihaz değişiminde `sirdas-local` ve Sinyal deposuyla birlikte temizlenir.
- **Mobil:** şifresi çözülmüş baytlar AsyncStorage'da base64 olarak tutulur (MVP; büyük dosyalar için sınırlıdır). Native dosya sistemi/SQLite'a taşınmalıdır.
- Yerel mesaj kaydı ek üst verisini (`id, ad, mime, boyut, anahtar, nonce, düz metin SHA-256, durum`) taşır. Bu veriler zaten düz metin geçmişle aynı cihaz-yerel tehdit modelindedir.

## 5. Arayüz

- **Web:** Besteci solunda ataç düğmesi; seçilen dosya için ad + boyut + kaldır düğmesi; isteğe bağlı açıklama. Gönderimde:
  - **Görsel** (`image/*`, SVG hariç): blob URL ile önizleme; tıklayınca veya indirme düğmesiyle indirilir.
  - **Diğer dosyalar:** ad + boyut + indirme düğmesi içeren dosya kartı.
  - İndirme sırasında/yoksa “Ek indiriliyor…”, başarısızsa “Ek indirilemedi · Yeniden dene”.
  - Balon `has-attachment` sınıfıyla genişletilir; açıklama varsa görselin/dosyanın altında görünür.
- **Mobil (Expo):** ekli mesaj balonunda `📎 dosya adı · hazır/indiriliyor/indirilemedi` etiketi ve açıklama gösterilir; dosya seçme, önizleme ve indirme arayüzü yoktur.
- **Erişilebilirlik:** ataç düğmesi “Dosya ekle”, dosya seçici “Dosya seç”, indirme düğmeleri “`<ad>` dosyasını indir” / “`<ad>` resmini indir” etiketlidir.

## 6. Güvenlik notları

- Şifreleme ve anahtar üretimi istemcide yapılır; sunucu anahtarı hiçbir aşamada görmez. `attachmentId` ve blob boyutu sunucuya görünür (metadata).
- Alıcı yetkisi mesaj gönderimiyle verilir; sunucu mesaj gövdesini okuyamadığı için hangi ekin hangi mesajla ilişkili olduğunu yalnızca gönderenin bildirdiği `attachmentId` üzerinden bilir. Kötü niyetli bir gönderen kendi yüklediği eki istediği alıcıya yetkilendirebilir; bu, ekin sahibi olması nedeniyle beklenen davranıştır.
- Yetki kaldırma yoktur: alıcıya bir kez yetki verildiğinde, ek silinene/süresi dolana kadar indirebilir. İndirdikten sonra cihazındaki kopya üzerinde sunucunun kontrolü yoktur.
- Dosya adı/MIME saldırgan tarafından seçilebilir; web'de adlar metin olarak gösterilir, MIME yalnızca `image/*` (SVG hariç) önizleme kararı için kullanılır. HTML/JS olarak çalıştırılmaz; indirme `Content-Disposition` yerine blob URL + `download` ile yapılır.
- EXIF/konum meta verisi dosyadan **çıkarılmaz**; dosya baytları olduğu gibi şifrelenir. Hassas görsellerde kullanıcı kendi cihazında temizlemelidir.
- Sunucu tarafında içerik taraması/virüs taraması yapılamaz (uçtan uca şifreli). Kötü amaçlı dosya riski istemcide (indirme öncesi onay, işletim sistemi korumaları) yönetilmelidir.
- Yükleme/indirme akışı istek başına bellek içi tampon kullanır; çok büyük dosyalar ve eşzamanlı yüklemeler için akış/nesne deposu gerekir.

## 7. Testler ve kanıt

### Sunucu testleri (`apps/server/test/attachments.test.ts`)

- Yetkisiz yükleme 401; yükleme 201 döner, boyut ve SHA-256 doğru; sunucu blob'u değiştirmeden saklar.
- Sahip indirebilir; mesaj gönderilmeden önce başka kullanıcılar 404 alır (varlık sızdırılmaz).
- Başkasının eki kendi mesajında kullanılamaz (`403 ATTACHMENT_NOT_OWNED`).
- Alice eki Bob'a gönderince Bob indirebilir, Carol indiremez; ek ikinci bir alıcıda yeniden kullanılabilir.
- Boş dosya 400, JSON içerik türü 400, bilinmeyen ek 404; bilinmeyen `attachmentId` ile mesaj 404.
- Hesap silinince ekleri ve yetkileri silinir; alıcılar artık indiremez.
- Eski ekler `cleanupExpired(30, 30)` ile temizlenir.

### Tarayıcı E2E'si (`e2e/attachments-test.mjs`)

Temiz veritabanı, gerçek Chrome, iki kullanıcı (Alice gönderen, Bob alıcı):

1. Alice 160×100 PNG görseli seçer, açıklama yazar ve gönderir.
2. Bob'da görsel önizlemesi yüklenir (`naturalWidth > 0`), açıklama ve dosya adı görünür; indirme düğmesiyle indirilen baytlar **orijinal PNG ile birebir aynıdır**.
3. Alice `notlar.txt` dosyasını (özel işaret metni içeren) açıklamayla gönderir; Bob'da dosya kartı görünür; indirilen içerik **birebir aynıdır**.
4. Ağ kayıtları: iki yükleme gövdesi AES-GCM etiketi kadar (+16 bayt) büyümüştür ve düz metin/orijinal baytlarla aynı değildir; dosya içeriği, dosya adı ve görsel açıklaması hiçbir yükleme veya mesaj isteğinde düz metin olarak yoktur. Mesaj istekleri şifreli metin ve `attachmentId` taşır.
5. Konsol hatası yoktur.

Kanıt: [`attachments-e2e-evidence.json`](attachments-e2e-evidence.json); ekran görüntüleri: [`screenshots/22-medya-eki-gonderim.png`](screenshots/22-medya-eki-gonderim.png), [`screenshots/23-medya-eki-alindi.png`](screenshots/23-medya-eki-alindi.png), [`screenshots/24-medya-dosya-alindi.png`](screenshots/24-medya-dosya-alindi.png).

### Çalıştırma

```powershell
# Temiz veritabanı ve API
npm run start:server

# Ayrı terminalde
npm run test:e2e:media
```

## 8. Bilinen sınırlar ve kalan işler

- **Web-only gönderme/indirme arayüzü:** Mobilde dosya seçici, önizleme ve indirme düğmesi yoktur; mobil ekli mesajı alır/çözer fakat kullanıcıya yalnızca etiket gösterir. Mobil medya deposu AsyncStorage/base64 ile sınırlıdır; native dosya sistemi/SQLCipher'a taşınmalıdır.
- **16 MB sınırı ve bellek içi işleme:** Büyük dosyalar, video/ses, parçalı (resumable) yükleme, ilerleme çubuğu ve iptal yoktur.
- **Önizleme yok:** Yalnızca görseller önizlenir; PDF/video/ses için yerleşik oynatıcı/thumbnail/blurHash yoktur. Küçük resim üretimi ve boyutlandırma yapılmaz.
- **Saklama:** Varsayılan 30 gün; bu süre içinde çevrimdışı kalan cihaz eki indiremez ve “Yeniden dene” başarısız olur. Alıcı cihazdaki kopya kalıcıdır. Sunucu tarafında kullanıcı başına depolama kotası/uyarı yoktur.
- **Nesne deposu yok:** Blob'lar SQLite'ta tutulur; üretim için S3/R2 benzeri şifreli nesne deposu, yaşam döngüsü politikası ve CDN gerekir.
- **Yetki kaldırma/mesaj silme yok:** Alıcı yetkisi ek silinene kadar geçerlidir; mesaj/ek silme, görüntüleme sonrası silme (view-once), süreli medya yoktur.
- **Meta veri temizliği yok:** EXIF/konum ve dosya adı olduğu gibi taşınır; dosya adı sunucuya görünmez ama alıcıya görünür.
- **Güvenlik:** Şifreleme `@noble/ciphers` AES-256-GCM + `@noble/hashes` SHA-256 ile yapılır; anahtar yönetimi cihaz-yereldir. Bağımsız kriptografi denetimi yoktur. Alıcı cihazın yerel deposu (web IndexedDB / mobil AsyncStorage) düz metin medya içerir; cihaz ele geçirilirse geçmiş gibi okunabilir.
- **Geçmiş aktarımı:** Yeni bağlanan cihaz eski ekleri devralmaz; yalnızca bağlandıktan sonra gelen ekler indirilir.
- **Test kapsamı:** Otomatik testler PNG ve metin dosyası ile sınırlıdır; çok büyük dosya, eşzamanlı yükleme, ağ kesintisi, yeniden deneme yolları ve mobil indirme arayüzü test edilmemiştir.
