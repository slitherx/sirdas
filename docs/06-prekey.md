# Prekey havuzu ve otomatik yenileme

Bu belge, tek kullanımlık prekey'lerin neden ve nasıl yenilendiğini açıklar.

> **Durum:** Tek kullanımlık EC/KEM prekey havuzu sunucu ve istemcide otomatik tamamlanıyor; API testleri ve gerçek SDK ile uçtan uca test geçti. İmzalı EC prekey ve son çare KEM anahtarının periyodik rotasyonu henüz yoktur.

## 1. Neden gerekli?

Her yeni oturum, hedef cihazın bir EC ve bir KEM tek kullanımlık prekey'ini tüketir. İlk kurulumda 40 EC + 8 KEM üretilir. Bunlar biterse:

- EC tek kullanımlık prekey olmadan el sıkışma 3-DH'e düşer; ileri gizlilik azalır.
- KEM tek kullanımlık prekey olmadan yalnızca son çare KEM kullanılır; oturum başına post-kuantum ileri gizlilik kaybolur.

Bu nedenle istemci, havuz düşük seviyeye indiğinde yeni tek kullanımlık anahtar üretip sunucuya eklemelidir.

## 2. Neden yalnızca tek kullanımlık anahtarlar?

İlk sürümde yenileme yalnızca tek kullanımlık EC/KEM prekey'leri ekler; **imzalı EC prekey ve son çare KEM anahtarına dokunmaz**.

- İmzalı/son çare anahtarları yeniden üretmek, halihazırda dağıtılmış ama henüz kullanılmamış prekey paketlerindeki eski anahtarlarla uyumsuzluk riski taşır (özellikle son çare KEM varsayılan olarak sabit ID 1 kullanır).
- SDK, değiştirilen imzalı prekey'leri bir süre saklasa da sunucu yalnızca güncel paketi dağıtır; karmaşık rotasyon zamanlaması ve eski paketlerin bakımı gerekir.
- Tek kullanımlık ekleme, mevcut oturumları ve uçuş halindeki paketleri etkilemez.

İmzalı prekey rotasyonu ve son çare KEM yenileme ayrı bir tasarım/denetim işidir (bkz. §5).

## 3. Protokol

### 3.1 Sunucu uç noktaları

| Yöntem | Yol | Görev |
|---|---|---|
| `GET` | `/api/devices/me/prekeys` | `{ ecOneTimeCount, kemOneTimeCount, maxEcKeyId, maxKemKeyId }` |
| `POST` | `/api/devices/me/one-time-prekeys` | Yalnızca yeni EC/KEM tek kullanımlık anahtarlar ekle; eklenen sayıları ve güncel durumu döndür |

- `ecOneTimeCount` / `kemOneTimeCount`: yalnızca **tüketilmemiş** anahtar sayısı.
- `max*KeyId`: o cihaza yüklenmiş **tüm** anahtarların (tüketilmişler dahil) en büyük ID'si.
- `INSERT OR IGNORE` ile mükerrer ID'ler atlanır; yanıt `counts.ecAdded` / `counts.kemAdded` gösterir.
- Yetki: Bearer + etkin cihaz. Cihaz değişmişse 409 `DEVICE_REPLACED`.

### 3.2 İstemci yenileme mantığı (`@sirdas/client-core` `PreKeyMaintainer`)

Varsayılan eşikler:

| Parametre | Varsayılan |
|---|---|
| Düşük EC eşiği | 15 |
| Düşük KEM eşiği | 3 |
| Yenileme EC adedi | 40 |
| Yenileme KEM adedi | 8 |

Akış:

1. Oturumdaki kullanıcının prekey durumu sunucudan alınır.
2. EC veya KEM eşiğin altındaysa ilgili havuz için yeni anahtar üretilir.
3. Başlangıç ID'si `max(sunucudaki max*KeyId, yerel kalan anahtarların max ID'si) + 1` olur. Böylece tüketilmiş eski ID'lerle ve önceki başarısız yüklemeden kalan yerel anahtarlarla çakışma olmaz.
4. `createOneTimePreKeyUpload` yeni anahtarları yerel depoya yazar ve yalnızca açık kısmı döndürür.
5. `POST /api/devices/me/one-time-prekeys` ile sunucuya eklenir; yanıttaki durum güncellenir.
6. Aynı anda yalnızca bir yenileme çalışır (`inFlight` promise).

Yenileme tetikleyicileri (`MessengerEngine`):

- Akış başladığında,
- WebSocket her `ready` olduğunda,
- Yeni bir gelen zarf başarıyla çözülüp teslim onayı verildikten sonra.

Hatalar yutulur; push/mesajlaşma akışını engellemez. Bir sonraki tetikleyicide yeniden denenir.

### 3.3 Neden güvenli?

- Yeni EC/KEM anahtarları aynı kimlik anahtarıyla imzalanır; paketleri alan istemciler SDK'da imzayı doğrular.
- Mevcut oturumlar etkilenmez; yalnızca bundan sonraki yeni oturumlar yeni prekey'leri kullanır.
- Eski tüketilmiş ID'ler yeniden kullanılmaz.
- İstemci yalnızca açık anahtarları yükler; özel anahtarlar cihazda kalır.

## 4. Testler

`apps/server/test/prekey.test.ts`:

1. **API sözleşmesi:** ilk durum sayıları; yeni EC/KEM ekleme; mükerrer ID'lerin atlanması; paket tüketiminin sayıları düşürmesi; yetkisiz/geçersiz istekler.
2. **Gerçek SDK entegrasyonu:**
   - Bob 5 EC + 2 KEM ile kaydolur.
   - Kendi token'ıyla 5 paket tüketir; EC ve KEM tek kullanımlık havuzu sıfırlanır.
   - `PreKeyMaintainer` gerçek API + gerçek SDK deposuyla 5 EC + 2 KEM ekler; `max` ID'ler 9 ve 3'e çıkar.
   - Stok yeterliyken ikinci çağrı yeni anahtar üretmez.
   - Yeni kullanıcı Carol, Bob'un paketini alır; yenilenen KEM prekey (keyId 2) kullanılır; şifreli mesajı Bob çözer.

## 5. Kalan işler

- [ ] İmzalı EC prekey'in periyodik rotasyonu (eski prekey'lerin bir süre saklanması, sunucunun eski paketleri ne kadar süre dağıttığı, istemci saklama/cull politikası).
- [ ] Son çare KEM prekey rotasyonu (artan keyId, eski anahtarın saklanması, replaysiz geçiş).
- [ ] Düşük stok/metadata izleme ve uyarı; sunucu metrikleri.
- [ ] Yenileme yüklemesi başarısız olursa yerel kuyruğa alıp aynı paketi yeniden deneme (şu an bir sonraki denemede yeni ID'lerle üretilir; eski yüklenmemiş anahtarlar sunucuya hiç gitmez).
- [x] Çoklu cihazda cihaz başına bağımsız havuz yönetimi: prekey uç noktaları, push token'ı ve zarflar cihaz başına çalışır; `PreKeyMaintainer` etkin cihazın oturumunu kullanır.
- [ ] Prekey tükenme oranının izlenmesi (çözülemeyen mesaj oranıyla birlikte).
