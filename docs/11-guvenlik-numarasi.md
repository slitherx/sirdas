# Güvenlik numarası, doğrulama ve kimlik değişimi uyarısı

> **Durum:** Güvenlik numarası hesaplama ve gösterimi, kişi başına “doğrulandı” durumu, kimlik değişiminin otomatik algılanması, sohbet içi uyarı bandı ve doğrulama ekranı **web'de** çalışıyor. **27/27 sunucu testi** ve gerçek Chrome **güvenlik numarası E2E'si** geçti. Doğrulama durumu cihaz başınadır (cihazlar arası senkron edilmez); mobil arayüz, QR kamera ile tarama ve native doğrulama henüz yoktur.

## 1. Neden?

Uçtan uca şifreleme, mesajları sunucudan korur; ancak **karşı tarafın gerçekten iddia ettiği kişi olduğunu** kullanıcıya kanıtlamaz. Sinyal protokolü ilk temasta anahtarı güvenir (TOFU). Bir saldırgan ilk temastan önce araya girerse veya bir cihazın kimliği beklenmedik biçimde değişirse, kullanıcı bunu ancak **bant dışı** (yüz yüze / güvenilir başka kanal) karşılaştıracağı bir **güvenlik numarası** ile fark edebilir.

## 2. Numara nasıl hesaplanır?

- **Yerel kimlik:** Bu cihazın Sinyal deposundaki hesap (ACI) kimlik anahtarları `createCompositeIdentityV1` ile kompozit kimliğe dönüştürülür.
- **Karşı kimlik:** `GET /api/users/:id/devices` yanıtındaki cihazların `identity` alanı (kompozit ACI kimliği) kullanılır. Bağlı cihazlar hesap kimliğini paylaştığı için **hangi cihazın** kimliği alındığı sonucu değiştirmez; yeni cihaz bağlamak güvenlik numarasını değiştirmez.
- **Numara:** SDK `generateCompositeSafetyNumber(localIdentity, remoteIdentity, localUserId, remoteUserId)` çağrısıyla üretilir (Sinyal spesifikasyonundaki 5.200 turlu SHA-512 parmak izi; kompozit sürüm v4). İki taraf da aynı girdileri farklı sırayla hesaplasa da **aynı** numarayı elde eder.
- **Gösterim:** 60 haneli sayı (5'li 12 grup), 30 emojilik temsil ve doğrulama için QR verisi (`qrData`, protobuf base64). Web arayüzü sayı ve emojiyi gösterir; QR kod görüntüsü/kamera taraması henüz yoktur.
- Numara ve emoji bir **gizli anahtar değildir**; yalnızca iki tarafın kimlik anahtarlarından türetilen bir karşılaştırma değeridir. Sunucuya gönderilmez, üretimi sunucu gerektirmez.

Doğrulama **yerel** bir işarettir: kullanıcı numarayı karşı tarafla karşılaştırıp “Numarayı doğruladım” dediğinde bu parmak izi bu cihazda kaydedilir. Sunucu kimin kimi doğruladığını bilmez. Doğrulama başka cihazlara otomatik yayılmaz; her cihaz kendi doğrulamasını yapar.

## 3. Durum modeli

Her kişi için yerel mesaj deposunun meta alanında (`safety:summary`) şu kayıt tutulur:

```ts
{
  knownHex: string;      // ilk görülen / son kabul edilen güvenlik numarası parmak izi
  knownAt: string;       // ISO zaman
  verifiedHex: string | null; // kullanıcının doğruladığı parmak izi
  changedAt: string | null;   // kimlik değişimi uyarısının başlangıcı (doğrulanınca null)
  identityJson?: string; // ucuz değişiklik ön kontrolü için uzak kimliğin JSON'u
}
```

- **İlk gözlem (TOFU):** Kayıt yoksa güncel numara `knownHex` olarak yazılır; uyarı üretilmez.
- **Aynı kimlik:** `identityJson` aynıysa pahalı güvenlik numarası hesabı tekrarlanmaz (her mesajda 5.200 turlu SHA-512 çalıştırmamak için). `knownHex` değişmez.
- **Kimlik değişti:** `knownHex` güncellenir, `changedAt` işaretlenir. `verifiedHex` eski numaraya aitti ve yeni numarayla eşleşmediği için **doğrulama düşer**. Kullanıcı yeni numarayı “Numarayı doğruladım” ile onaylayınca `verifiedHex = knownHex`, `changedAt = null` olur.
- **Doğrulamayı kaldır:** `verifiedHex = null`; kimlik kaydı korunur.
- **Cihaz türü:** Aynı hesabın ikinci cihazı bağlandığında hesap kimliği değişmediğinden güvenlik numarası ve doğrulama durumu değişmez.

## 4. Kimlik değişimi algılama ve SDK güven kaydı

SDK, kişi kimliğini yerel olarak sabitler (TOFU) ve değişen kimlikle yeni oturum kurmayı `UntrustedIdentityError` ile reddeder. Bu nedenle motor, değişimi algıladığında SDK deposunda `acceptContactIdentityRotation(address, yeniKimlik)` çağrısını yapar; eski oturumlar silinir ve yeni kimlikle oturum yeniden kurulur. **Mesajlaşma durmaz; ancak kullanıcıya belirgin uyarı gösterilir ve doğrulama düşer.** Bu, “TOFU + belirgin uyarı” politikasıdır (sert engelleme değildir; aşağıdaki sınırlara bakın).

Algılama noktaları:

1. **Gönderim:** Mesaj gönderilirken alıcının cihaz listesi ve kimliği okunur (`observePeerDevices`); kimlik bilinen kayıttan farklıysa değişiklik işaretlenir, uyarı bandı çıkar, güvenlik numarası yeniden hesaplanır ve oturum döndürülür.
2. **Gelen mesaj:** Çözme başarısız olursa güncel uzak kimlik sunucudan okunur; değişiklik varsa kimlik kabul edilir ve mesaj **bir kez daha** çözülmeyi dener. Uyarı gösterilir.
3. **Güvenlik ekranı:** Modal açıldığında güncel numara hesaplanır; değişiklik varsa uyarı ve yeni numara gösterilir, kimlik kabul edilir.
4. **İlk gelen mesaj:** Kişinin ilk kimliği bilinen olarak kaydedilir.

Değişiklik uyarısı kullanıcı yeni numarayı doğrulayana kadar sohbet başlığında **“Numara değişti”** ve sohbet üstünde kırmızı **uyarı bandı** olarak kalır; “Numarayı doğrula” eylemi modalı açar. Doğrulama sonrası bant kalkar ve başlık “Doğrulandı” olur.

## 5. Arayüz

- **Sohbet başlığı:** Sağ üstte güvenlik düğmesi: `Doğrula` (nötr) / `Doğrulandı` (yeşil) / `Numara değişti` (kırmızı). Tıklanınca güvenlik numarası modalı açılır.
- **Modal:** Kişi adı, açıklama, 60 haneli numara (5'li gruplar, 4 sütun), 30 emoji, durum (“Doğrulandı” / “Henüz doğrulanmadı”), değişiklik varsa kırmızı uyarı, **Numarayı doğruladım** (veya **Doğrulamayı kaldır**) ve **Kapat**.
- **Uyarı bandı:** Kimlik değişince sohbetin üstünde “X için güvenlik numarası değişti…” ve **Numarayı doğrula** düğmesi.
- **Sohbet listesi/kişi listesi:** Doğrulama rozeti henüz yoktur (yalnızca açık sohbetin başlığında görünür).
- **Mobil:** `client-core` güvenlik API'si mobil istemcide de derlenir; mobil sohbet ekranında güvenlik numarası arayüzü **henüz yoktur**.

## 6. Testler ve kanıt

### Sunucu/entegrasyon testleri (`apps/server/test/safety-number.test.ts`)

- Gerçek SDK kimlikleriyle iki kullanıcı: güvenlik numarası, emoji ve parmak izi iki tarafta aynı; sayı 60 hane; QR verisi üretiliyor; ilk görülen kimlik değişiklik uyarısı üretmiyor.
- Doğrulama kaydedilir; aynı yerel depoyla yeni izleyici (yeniden yükleme) doğrulamayı korur; doğrulama kaldırılabilir.
- Bob'un cihaz kimliği yeni kimlik/prekey paketiyle değiştirilir: Alice'in gördüğü numara değişir, `changed` işaretlenir, önceki doğrulama düşer; Bob'un yeni cihazı aynı yeni numarayı hesaplar; Alice yeni numarayı doğrulayınca uyarı kalkar.

### Tarayıcı E2E'si (`e2e/security-number-test.mjs`)

Temiz veritabanı ve gerçek Chrome ile iki kullanıcı:

1. Alice ve Bob kaydolur, ilk şifreli mesaj iletilir.
2. Alice güvenlik modalını açar: 60 haneli numara + emoji görünür, durum “Henüz doğrulanmadı”; **Numarayı doğruladım** → “Doğrulandı”, kapatınca başlık “Doğrulandı”.
3. Bob aynı modalı açar: numara ve emoji **birebir aynı**, durum “Henüz doğrulanmadı”.
4. Alice sayfayı yeniler: doğrulama durumu korunur.
5. Sunucuda Bob'un cihaz kimliği yeni bir kimlik/prekey paketiyle değiştirilir; eski Bob istemcisi kapatılır.
6. Alice yeni bir mesaj gönderir: motor değişikliği otomatik algılar, **uyarı bandı** ve başlıkta “Numara değişti” çıkar; mesaj yeni kimlikle şifrelenip gönderilir.
7. “Numarayı doğrula” → modalda kırmızı uyarı, **yeni numara** (eskisinden farklı) ve “Henüz doğrulanmadı” görünür.
8. **Numarayı doğruladım** → “Doğrulandı”; kapatınca uyarı bandı kalkar, başlık “Doğrulandı” olur.

Kanıt: [`security-number-e2e-evidence.json`](security-number-e2e-evidence.json); ekran görüntüleri: [`screenshots/18-guvenlik-numarasi.png`](screenshots/18-guvenlik-numarasi.png), [`screenshots/19-guvenlik-numarasi-dogrulandi.png`](screenshots/19-guvenlik-numarasi-dogrulandi.png), [`screenshots/20-guvenlik-numarasi-degisti.png`](screenshots/20-guvenlik-numarasi-degisti.png), [`screenshots/21-guvenlik-numarasi-yeni.png`](screenshots/21-guvenlik-numarasi-yeni.png).

### Çalıştırma

```powershell
# Temiz veritabanı ve API
npm run start:server

# Ayrı terminalde
npm run test:e2e:security
```

## 7. Bilinen sınırlar ve kalan işler

- **Doğrulama cihaz başınadır:** Bağlı ikinci cihazda aynı kişiyi yeniden doğrulamak gerekir; SDK'nın cihazlar arası doğrulama senkronu (`syncRead...`/safety sync) kullanılmıyor. Sunucu doğrulama durumunu bilmez.
- **Sert engelleme yok:** Kimlik değişince mesajlaşma durmaz; yeni kimlik kabul edilir ve kullanıcı uyarılır. Doğrulanmamış yeni kimliğe otomatik gönderim isteyen bir saldırgan, kullanıcı uyarıyı görmezden gelirse trafiği okuyabilir. Daha katı bir politika (doğrulayana kadar gönderimi engelleme) ve güvenlik numarası değişimi için ikinci bir onay ekranı değerlendirilmelidir.
- **İlk temas (TOFU) riski:** İlk görülen kimlik doğrulanmadan kabul edilir; anahtar şeffaflığı/bağımsız sunucu doğrulaması yoktur. Kullanıcılar ilk sohbette numarayı karşılaştırmalıdır.
- **QR tarama/görüntüleme yok:** `qrData` üretilir ancak web'de QR kod çizilmez; kamera ile tarama ve `qrData` karşılaştırması eklenmelidir.
- **Kimlik değişimi tespiti anlık değildir:** Bir sonraki gönderim, gelen mesaj çözme hatası veya güvenlik ekranının açılmasıyla algılanır; arka planda periyodik denetim yoktur.
- **Sohbet listesi/kişi rozeti yok:** Doğrulama ve değişiklik durumu yalnızca açık sohbet başlığında/bantta görünür.
- **Mobil ve native:** Mobilde güvenlik numarası arayüzü yoktur; native cihazlarda depo/anahtar davranışı doğrulanmadı.
- **Yalnızca ACI:** Güvenlik numarası ACI kimliğinden hesaplanır; PNI (telefon numarası kimliği) kullanılmaz.
- **Doğrulama geçmişi:** Kullanıcının ne zaman doğruladığına dair yerel bir zaman damgası tutulur (`knownAt`/doğrulama anı ayrı tutulmaz); denetim günlüğü veya ekran görüntüsü/kanıt saklama yoktur.
- **Sunucu değişikliği gerektirmez:** Kimlikler zaten cihaz listesinde açıktır; bu özellik sunucu şemasını/API'sini değiştirmez.
