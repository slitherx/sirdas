# Güvenlik, tehdit modeli ve yayın öncesi açık kalemler

> **Durum:** Bu bir MVP güvenlik değerlendirmesidir; bağımsız denetim değildir. Üretim yayını öncesi bağımsız güvenlik denetimi ve sızma testi zorunludur.

## 1. Kapsam ve iddialar

Sırdaş, mesaj içeriğini **uçtan uca** şifreler: düz metin istemcide oluşur, istemcide şifrelenir ve yalnızca alıcı cihazda çözülür. Sunucu; özel anahtarları, mesaj düz metnini veya ek içeriğini görmez. Bu iddia aşağıdaki mekanizmalara dayanır:

- **OpenE2EE Signal Protocol SDK 16.0.0**: PQXDH anahtar anlaşması, Double Ratchet, ML-KEM-1024 (post-kuantum), imzalı prekey'ler, cihaz başına kimlik ve oturum durumu.
- İstemcide üretilen özel anahtarlar yalnızca SDK'nın IndexedDB deposunda kalır; sunucuya giden paket yalnızca açık kısımdır.
- Sunucu zarf içeriğini yorumlamaz; yalnızca saklar, iletir ve teslimden sonra şifreli metni siler.
- İlk mesaj için prekey paketi sunucudan gelir; tek kullanımlık prekey'ler atomik tüketilir.

**Uyumluluk notu:** OpenE2EE SDK bağımsız bir uygulamadır; Signal Messenger LLC veya Signal Technology Foundation'a bağlı değildir. WhatsApp/Signal ile tel uyumluluğu yoktur. Signal protokolü belirtimlerine uyum bir tasarım hedefidir, bu depoda bağımsız olarak doğrulanmamıştır ([SDK durumu](https://docs.open-e2ee.dev/)).

## 2. Tehdit modeli

### 2.1 Korunması hedeflenenler

| Tehdit | Bu mimaride koruma |
|---|---|
| Sunucu operatörü/çalışanı mesajları okumak isterse | Sunucuda düz metin ve özel anahtar yok; yalnızca şifreli zarf |
| Sunucu veritabanı sızarsa (teslim edilmemiş mesajlar) | Zarf şifreli; kimlik/prekey'ler açık anahtar; parolalar scrypt karması; refresh token'lar hash'li |
| Ağ dinleyicisi (pasif) | TLS/WSS (üretimde zorunlu); ayrıca uçtan uca şifreleme |
| Sunucu üzerinden geçmiş trafiğin sonradan çözülmesi | Her mesajda Double Ratchet; tek kullanımlık prekey'lerle el sıkışma; post-kuantum KEM |
| Cihaz çalınsa / tarayıcı profili kopyalansa (kısmi) | Sinyal deposu kayıtları AES-256-GCM ile şifreli; ancak anahtar aynı origin'de olduğundan tam koruma değildir (aşağıya bakın) |
| Bir cihazın ele geçirilmesi | Cihazlar tek tek kaldırılabilir: cihaz satırı, bekleyen zarfları, push token'ı ve refresh token'ları silinir; WS kapatılır. Diğer cihazlar etkilenmez. Kaldırılan cihazın cihaza bağlı erişim token'ı 15 dk'ya kadar geçerli kalabilir; cihaza bağlı uç noktalarda 409 alır. Yerel geçmiş uzaktan silinmez. |
| Aynı mesajın tekrar gönderilmesi | `clientMessageId` idempotentliği; alıcı yerel anahtarla tekrarı ayıklar |
| Prekey'in iki kez verilmesi | `BEGIN IMMEDIATE` işlemi + koşullu `UPDATE ... WHERE consumed_at IS NULL`; `UNIQUE` kısıtları |

### 2.2 Korunmayanlar / sınırlar

- **Ele geçirilmiş cihaz veya kötü amaçlı yazılım.** Ekrandaki veya bellekteki düz metni, oturum anahtarlarını okuyabilir.
- **Kötü niyetli veya ele geçirilmiş sunucu + istemci kodu.** Web'de şifreleyen JavaScript'i sunucu dağıtır; sunucu farklı bir istemci kodu sunarsa E2EE iddiası çöker. Ayrıca sunucu, açık kimlik anahtarlarını (TOFU) değiştirebilir; güvenlik numarası doğrulaması olmadan kullanıcı bunu fark etmeyebilir.
- **XSS ve üçüncü taraf scriptler.** Tarayıcıdaki herhangi bir script, açık mesajları, token'ları ve anahtar kullanımını ele geçirebilir. "IndexedDB şifreli" olması XSS'e karşı koruma değildir.
- **Session replay / analitik.** Sayfa içeriğini kaydeden her araç E2EE'yi bozar. Bu projede yasaklanmalıdır.
- **Metadata analizi.** Sunucu kime, ne zaman, hangi cihazdan, hangi boyutta mesaj gittiğini ve ne zaman teslim/okundu yapıldığını görür. Sealed sender, padding, gecikme karıştırma yoktur.
- **Push altyapısı metadata'sı.** Alıcı çevrimdışıysa Expo Push Service (ileride FCM/APNs) cihaz token'ını, bildirim zamanını, genel "Yeni bir mesajınız var." metnini ve opak `envelopeId`'yi görür. Mesaj içeriği, gönderen adı ve kişi listesi görünmez. Push token'ı cihaz kaydına bağlıdır; çıkışta ve cihaz değişiminde silinir.
- **Kimlik doğrulama / hesap güvenliği.** E-posta + parola; e-posta bağlantılı şifre sıfırlama (30 dk, tek kullanımlık token, tüm refresh oturumlarının iptali; [`08-sifre-sifirlama.md`](08-sifre-sifirlama.md)) ve e-posta doğrulama (24 saat, tek kullanımlık bağlantı; üretimde varsayılan zorunlu; [`09-eposta-dogrulama.md`](09-eposta-dogrulama.md)) eklendi. **Çoklu cihaz:** aynı hesap 5 cihaza kadar kullanılabilir; yeni cihaz ancak bağlı bir cihazın onayladığı bağlantı kodu + uçtan uca şifreli kimlik aktarımıyla eklenir ([`10-coklu-cihaz.md`](10-coklu-cihaz.md)). Cihazlar hesap kimliğini (ACI) paylaşır, oturum/prekey'leri ayrıdır. Güvenlik numarası doğrulaması ve kimlik değişimi uyarısı web'de eklendi ([`11-guvenlik-numarasi.md`](11-guvenlik-numarasi.md)); doğrulama cihaz başına yereldir, kimlik değişiminde yeni kimlik kabul edilir, doğrulama düşer ve kullanıcı uyarılır (sert gönderim engeli yoktur). MFA, oturum çalma tespiti, güvenlik numarası doğrulaması ve erişim token'ının anında iptali yoktur. E-posta hesabı ele geçirilirse saldırgan parola sıfırlaması veya yeni cihaz bağlama onayıyla hesabı ele geçirebilir; e-posta güvenliği bu nedenle kritiktir.
- **Alıcının içeriği paylaşması** (ekran görüntüsü, iletme, fotoğraf). E2EE bunu engellemez; "kaybolan mesaj" vb. özellikler yoktur.
- **Yedekleme.** Sunucu yedeği yok; cihaz/veri kaybı geçmişin kaybıdır (tasarım gereği, kullanıcıya açıkça anlatılmalı).
- **Doğrulama (deniability) ve inkar edilebilirlik** gibi protokol özellikleri bu depoda ürün olarak sunulmaz; SDK'nın sağladığı çerçeveye güvenilir.
- **Yan kanallar:** zamanlama, güç, ağ gecikmesi, cihaz parmak izi gibi ileri tehditler kapsam dışıdır.
- **DoS/DDoS.** IP tabanlı hız sınırı vardır; dağıtık saldırı, kaynak tükenmesi, mesaj bombardımanı ve maliyet saldırıları için üretim seviyesi koruma yoktur.

## 3. Kriptografik yapı ve entegrasyon

### 3.1 Kullanılan bileşenler

- **SDK:** `@open-e2ee/signal-protocol-sdk@16.0.0`, MIT/Apache-2.0. Proje, Signal Messenger'a ait değildir; bağımsız bir TypeScript uygulamasıdır.
- **Protokol:** PQXDH (X25519 + ML-KEM-1024) ile oturum kurulumu; Double Ratchet ile mesaj başına ileri gizlilik; imzalı EC prekey ve tek kullanımlık EC/KEM prekey'ler; son çare KEM prekey.
- **Kimlik:** Cihaz başına kimlik; ACI/PNI ayrımı bu MVP'de kullanılmaz (`enablePniKeys` kapalı; kullanıcı kimliği uygulama UUID'sidir).
- **Depolama:** Web'de SDK `indexedDbStore()`; kayıtlar AES-256-GCM ile şifrelenir, veritabanı anahtarı aynı origin'deki IndexedDB'de tutulur. Bu, **aynı origin'de çalışan scripte karşı koruma sağlamaz**.
- **Uygulama geçmişi:** `sirdas-local` IndexedDB'sinde düz metin olarak tutulur. Bu bilinçli bir cihaz-yerel tercihtir; tarayıcı profili kopyalanırsa okunabilir. Çıkışta temizlenir.

### 3.2 Bu depodaki entegrasyon

- Sunucu, SDK'nın relay adaptörünü kullanmaz. Cihazlar `establishSession / encryptMessage / decryptMessage` düşük seviyeli API'lerini kullanır (ayrıntı: [`01-mimari.md`](01-mimari.md) §7). Bu nedenle SDK'nın otomatik retry, sealed sender, çoklu cihaz ve grup mantığı devrede değildir.
- Sunucu prekey paketini şekil/boyut olarak doğrular; **kriptografik imzayı doğrulamaz**. İmza doğrulaması SDK'nın `establishSession` çağrısında yapılır. Sunucu yalnızca açık paketi taşır.
- İstemci, karşı tarafın cihaz kimliği değiştiğinde yerel oturumu silip yeniden kurar; kullanıcıya güvenlik numarası değişikliği uyarısı göstermez. Bu, kimlik değişimi saldırısına karşı görünürlük sağlamaz.
- Prekey'lerin ilk kurulumda 40 EC + 8 KEM üretilmesi ve sunucuda tek kullanımlık tüketilmesi dışında yenileme/rotasyon yoktur.
- İlk mesaj prekey mesajıdır; sonraki mesajlar Double Ratchet mesajıdır. Testte bu, 2.736 → 424 karakterlik zarf boyutuyla doğrulanmıştır.

### 3.3 Bu depoda yapılan doğrulamalar

| Kontrol | Kanıt |
|---|---|
| Mesaj içeriği şifreli metinde yok | `e2ee-flow` testi ve tarayıcı testi; `ciphertext.includes('Merhaba')` false |
| Sunucu DB'sinde düz metin yok | Tarayıcı testi sonrası `envelopes` taraması: 3 zarf, 0 düz metin; ağ istekleri 3/3 şifreli |
| Teslimden sonra sunucu şifreli metni de tutmuyor | `markDelivered` sonrası `ciphertext = ''`; DB'de 3 zarfın tamamı boş |
| Prekey tekrarı yok | `unit.test.ts`: art arda 4 paket isteği farklı EC/KEM ID'leri, sonra son çare KEM |
| Yetkisiz erişim | Token'sız istek 401; cihazsız kullanıcı mesaj gönderemez (409) |
| Cihaz değişimi | Yeni cihaz kaydı bekleyen zarfları siler; eski cihazın WS oturumu kapanır |
| Refresh token döndürme | Eski token ile ikinci yenileme 401 |
| Parola | scrypt + rastgele tuz; sabit zamanlı karşılaştırma |
| Girdi doğrulama | zod; mesaj, cihaz, prekey boyut sınırları; gövde limiti 512 KB |
| Hız sınırı | Auth 20/dk, mesaj 240/dk (IP başına, bellek içi) |
| Tarayıcı konsol hatası | Tarayıcı testi: 0 hata |

**Test edilmeyenler:** bağımsız kriptografi incelemesi, yük/DoS, çoklu sekme yarışı, kötü ağ/gecikme, Postgres eşzamanlılığı, iOS/Android, güvenlik duvarı/WAF, tedarik zinciri saldırıları.

## 4. Web'e özgü riskler

1. **Sunucu şifreleyen kodu dağıtır.** Kullanıcı her sayfa açılışında sizin JavaScript'inizi indirir. Sunucu ele geçirilirse farklı kod sunabilir. Bu, web E2EE'nin yapısal sınırıdır ([OpenE2EE tarayıcı notları](https://docs.open-e2ee.dev/start/browser)). Azaltım: sıkı CSP, alt kaynak bütünlüğü (SRI), bağımlılık en aza indirme, saydamlık/günlük derleme, mobil/desktop birincil seçenek.
2. **XSS.** Token'lar `localStorage`'da; açık mesajlar DOM'da; aynı origin'deki her script ikisine de erişebilir. Azaltım: `script-src 'self'`, inline/eval yok, üçüncü taraf script yok, kullanıcı içeriğini `innerHTML` ile basmama (React varsayılanı), bağımlılık taraması, güvenlik başlıkları. Bu depoda CSP hâlâ **üretim yapılandırmasında eklenmelidir**.
3. **Tarayıcı depolama kalıcılığı.** Kullanıcı site verilerini temizlerse kimlik, oturumlar ve geçmiş gider; bu bir "yeni cihaz"dır. Safari/ITP ve depolama tahliyesi riski vardır.
4. **Çoklu sekme.** Aynı origin'deki iki sekme Sinyal deposunu paylaşır; eşzamanlı ratchet güncellemeleri yarışabilir. SDK uyarılarına göre lider sekme/kilitleme gerekir; MVP bunu garanti etmez.
5. **Token saklama.** Üretimde refresh token için `HttpOnly; Secure; SameSite` çerez veya eşdeğeri değerlendirilmeli; en azından CSP ve XSS önlemleri zorunludur.

## 5. Yayın öncesi kapatılması gereken güvenlik açıkları (öncelik sırasıyla)

### P0 — Yayın engelleyici

1. **Bağımsız güvenlik denetimi** (protokol entegrasyonu, istemci, sunucu, çoklu cihaz) ve kritik/yüksek bulguların kapatılması.
2. **Prekey yenileme/rotasyon ve düşük stok yönetimi.** Tek kullanımlık EC/KEM havuzunun otomatik yenilenmesi eklendi ve gerçek SDK ile test edildi (bkz. [`06-prekey.md`](06-prekey.md)). Yayın öncesi kalan: imzalı EC prekey ve son çare KEM'in periyodik rotasyonu, düşük stok izleme/uyarı, başarısız yenileme yüklemesinin kuyruğa alınması. Aksi halde tüm yeni oturumlar son çare KEM anahtarına düşebilir; ileri gizlilik ve dayanıklılık azalır.
3. **Çoklu cihaz güvenliği:** bağlantı koduyla cihaz bağlama (SDK cihaz aktarımı v2: ECDH + HKDF + AES-256-GCM + HMAC), cihaz iptali ve cihaz başına anahtar/oturum izolasyonu eklendi. Güvenlik numarası doğrulaması ve kimlik değişimi uyarısı web'de eklendi: 60 haneli SDK kompozit parmak izi doğrulanabilir, kimlik değişince doğrulama düşer ve uyarı gösterilir (TOFU + belirgin uyarı; doğrulanmamış yeni kimliğe gönderim sert biçimde engellenmez, doğrulama cihaz başına yereldir; bkz. [`11-guvenlik-numarasi.md`](11-guvenlik-numarasi.md)). Yayın öncesi kalan: QR kamera ile eşleştirme/tarama, doğrulama durumunun cihazlar arası senkronu, geçmiş aktarımının şifreli yedeği, uzaktan yerel veri silme, daha katı doğrulanmamış kimliğe gönderim politikası, native cihazda doğrulama ve bağımsız denetim.
4. **Bildirim ve yedekleme:** İçeriksiz push sunucu tarafı ve mobil istemci kodu eklendi (fake sağlayıcıyla test edildi). Yayın öncesi native cihazda izin/token/teslim doğrulanmalı, EAS proje kimliği yapılandırılmalı, push outbox/receipt takibi ve token temizliği tamamlanmalı; sağlayıcı sözleşmesi/KVKK aydınlatması yapılmalı. Kullanıcı anahtarı olmadan sunucu yedeği yoktur; kayıp riski kullanıcıya açıkça anlatılmalı.
5. **Hesap güvenliği:** E-posta bağlantılı şifre sıfırlama ve e-posta doğrulama eklendi. Yayın öncesi kalan: güçlü parola politikası/sızmış parola kontrolü, MFA, oturum/cihaz yönetimi, şüpheli giriş bildirimi, cihaz devre dışı bırakma, sıfırlama sonrası erişim token'ı/WebSocket'lerin anında iptali (şu an 15 dk'ya kadar geçerli), alıcı e-posta başına gönderim kotası, doğrulanmamış hesapların temizliği, e-posta değiştirme akışı.
6. **Hesap silme ve veri sahibi hakları.** Parola onaylı uygulama içi hesap silme eklendi: sunucudaki zarflar/makbuzlar, cihazlar/prekey'ler, push token'ları, refresh token'lar ve kullanıcı siliniyor; açık oturumlar kapatılıyor; web/mobil arayüz ve testler mevcut (bkz. [`07-hesap-silme.md`](07-hesap-silme.md)). Yayın öncesi kalan: veri indirme, yedeklerden/loglardan silme, çoklu cihazda uzaktan temizlik, telefon/OAuth için taze re-auth, herkese açık veri silme sayfası.
7. **Üretimde CSP, güvenlik başlıkları, HTTPS/HSTS, gizli anahtar yönetimi, yedekleme/geri yükleme, izleme ve olay müdahalesi.**

### P1 — Yayın kalitesi / uyum

8. Şifreli makbuzlar veya en azından sunucunun okundu zamanını görmesini azaltma; sealed sender ve metadata azaltma değerlendirmesi.
9. JWT'nin cihaza bağlanması, erişim token'ı iptali, refresh token aile takibi ve reuse tespiti.
10. Parola karması maliyetinin güncellenmesi (Argon2id veya daha yüksek scrypt parametreleri); rate limit'un Redis tabanlı dağıtık hale getirilmesi.
11. Bağımlılık SBOM'u, lisans bildirimleri, tedarik zinciri (imzalı derleme, `npm ci`, SRI, Dependabot benzeri tarama).
12. Web'de token'ları `HttpOnly` çereze taşıma veya eşdeğer sıkılaştırma; CSP raporlama.
13. Kaynak kodu incelemesi için tehdit modeli atölyesi; hata bildirimi/koordineli açıklama politikası.
14. Mobil cihaz güvenliği: native build/SQLCipher cihazda doğrulanmalı; uygulama geçmişi ilk iskelette AsyncStorage'da düz metin olduğundan üretim öncesi şifreli SQLite, ekran görüntüsü engelleme, biyometrik kilit ve cihaz yedeği politikası ele alınmalı.
15. Push: token'lar cihaz başına tutulur ve çıkışta/cihaz değişiminde temizlenir; buna karşın native cihazda doğrulama, sağlayıcı ticket/receipt takibi, `DeviceNotRegistered` temizliği ve kuyruk tabanlı yeniden deneme yoktur. Push yalnızca WebSocket bağlantısı yokken gönderilir.

### P2 — İleri seviye

15. Gruplar/sealed sender ve SDK retry için relay adaptörüne geçiş ve ilgili denetim; 1:1 çoklu cihaz kendi taşımamızla çalışıyor.
16. Sealed sender, padding, gecikme karıştırma, anonim kimlik doğrulama (ör. Privacy Pass) değerlendirmesi.
17. Harici içerik taraması yapmadan kötüye kullanım tespiti (graf/hız sinyalleri, kullanıcı şikâyetleri).
18. E2EE yedekleme/cihaz transferi tasarımı ve kriptografik incelemesi.

## 6. KVKK / GDPR ve yasal notlar

Bu bölüm hukuki tavsiye değildir; yayın öncesi uzman görüşü alın.

- **Veri envanteri:** hesap bilgileri (e-posta, görünen ad, parola karması), cihaz kimlikleri, açık anahtarlar, şifreli zarflar (teslimden sonra silinir), teslim/okundu metadata'sı, IP/oturum günlükleri, push token'ları (mobil), şifre sıfırlama token karmaları/e-posta gönderim kayıtları (SMTP sağlayıcısında), **şifreli ek blob'ları (opak, sahip + boyut + şifreli metin SHA-256'sı, varsayılan 30 gün) ve indirme yetkileri (alıcı kullanıcı)**, destek yazışmaları.
- **İşleme amacı ve hukuki temel:** hizmetin sunulması/sözleşmenin ifası; güvenlik/ suiistimal önleme (meşru menfaat); açık rıza gerektiren analitik/pazarlama yok.
- **Aydınlatma:** E2EE'nin neyi koruduğu, metadata'nın görüldüğü, cihaz değişiminde ne olduğu, geçmişin kaybolabileceği açıkça yazılmalı.
- **Saklama:** teslim edilmemiş zarflar en fazla 30 gün; teslimden sonra şifreli metin silinir; metadata ve makbuzlar için saklama süresi belirlenmeli; hesap silmede tüm ilgili veriler silinmeli/anonimleştirilmeli.
- **Veri sahibi hakları:** erişim, düzeltme, silme, taşınabilirlik; E2EE nedeniyle içerik sunucuda tutulmadığı için erişim talebi cihazla sınırlıdır; süreç yazılı olmalı.
- **Yurt dışı aktarım / işleyenler:** SMS sağlayıcısı, e-posta, push, hosting, hata izleme. Veri işleme sözleşmeleri ve standart sözleşmeler gerekli olabilir.
- **DPIA (Veri Koruma Etki Değerlendirmesi):** E2EE, metadata, cihaz kimlikleri ve yüksek riskli işleme için gerekli olabilir.
- **Çocuk güvenliği ve içerik moderasyonu:** E2EE, içerik taramasını imkânsız kılar; birçok ülke hukuku platformlardan zararlı içeriğe karşı önlem bekler. Kullanıcı şikâyeti, yaş kapısı, engelleme, yasal talep süreci ve gerekirse bölgesel kısıtlar hukuki danışmanlıkla tasarlanmalıdır.
- **İhlal bildirimi:** veri ihlali durumunda bildirim süreçleri, etkilenen veri türleri (E2EE nedeniyle içerik değil metadata/hesap) netleştirilmeli.
- **Marka:** "Sırdaş" çalışma adıdır; tescil araştırması yapılmalıdır. WhatsApp adı/logosu/arayüz taklit edilmemelidir. WhatsApp entegrasyonu yalnızca resmi WhatsApp Business API üzerinden yapılmalıdır.
- **Şifreleme ihracatı:** mobil uygulama mağaza başvurularında şifreleme beyanı ve ülkeye özel ihracat düzenlemeleri kontrol edilmelidir.

## 7. Olay müdahale ve sorumlu açıklama

Yayından önce yazılı hale getirilmeli:

- Güvenlik açığı bildirim adresi ve PGP/anahtar; 90 günlük koordineli açıklama hedefi.
- Olay seviyeleri, ilk müdahale, adli kayıt (içerik loglanmadan), kullanıcı bildirimi, düzenleyici bildirimi, düzeltme ve kök neden analizi.
- Cihaz/oturum iptali, anahtar rotasyonu, JWT/refresh token sıfırlama, prekey sıfırlama tatbikatı.
- Tedarikçi kesintisi (SMS, push, relay) senaryoları.
- Kriz iletişimi ve basın açıklaması şablonu.

## 8. Yayın öncesi güvenlik listesi (özet)

- [ ] Bağımsız denetim tamamlandı; P0/P1 bulguları kapatıldı.
- [ ] Tehdit modeli ve veri akışı gözden geçirildi; kullanıcıya açık vaatler denetimle uyumlu.
- [x] Tek kullanımlık EC/KEM prekey havuzunun otomatik yenilenmesi + testler. Kalan: imzalı EC prekey / son çare KEM rotasyonu, stok izleme/uyarı, başarısız yükleme kuyruğu.
- [x] Çoklu cihaz bağlama (kopyala-yapıştır bağlantı kodu, şifreli hesap kimliği aktarımı), cihaz listesi/uzaktan kaldırma (web), cihaz başına token/prekey/zarf. Kalan: QR eşleştirme, mobil onay ve cihaz yönetimi, geçmiş aktarımı, uzaktan yerel silme, native doğrulama.
- [x] Güvenlik numarası doğrulaması (web; 60 hane + emoji, doğrulama kalıcı) ve kimlik değişimi uyarısı (otomatik algılama, doğrulamanın düşmesi). Kalan: QR tarama, cihazlar arası doğrulama senkronu, sohbet listesi rozetleri, mobil ekran, sert gönderim engeli politikası, bağımsız denetim.
- [x] Şifreli medya/dosya ekleri (web): AES-256-GCM + SHA-256, opak blob, sahip/alıcı yetkilendirmesi, 16 MB sınır, 30 gün saklama, hesap silme cascade. Kalan: mobil gönderme/indirme arayüzü, büyük dosya/nesne deposu, thumbnail/EXIF temizliği, içerik taraması, yetki kaldırma, kota, bağımsız kriptografi denetimi.
- [ ] HTTP güvenlik başlıkları + CSP + HSTS; üçüncü taraf script/session replay yok.
- [ ] Token saklama modeli sıkılaştırıldı; oturum iptali.
- [x] E-posta bağlantılı şifre sıfırlama (30 dk, tek kullanımlık token, refresh oturumlarının iptali; web akışı + mobil talep). Kalan: e-posta doğrulama, MFA, erişim token'ı anında iptali, alıcı başına e-posta kotası, gerçek SMTP testi.
- [x] E-posta doğrulama (24 saat, tek kullanımlık token; üretimde varsayılan zorunlu; web otomatik bağlantı + mobil panel). Kalan: telefon/SMS doğrulaması, e-posta değiştirme, doğrulanmamış hesap temizliği, alıcı başına kota, gerçek SMTP teslimi.
- [ ] Parola karması/rate limit/DoS koruması üretim seviyesinde.
- [ ] Üretim DB'si, yedek/geri yükleme, şifreleme, gizli anahtar yönetimi.
- [ ] Loglarda düz metin/şifreli metin yok; hata izleme kırmızıya boyalı.
- [x] Uygulama içi hesap silme (web + mobil; sunucu testleri). Kalan: veri indirme, aydınlatma, DPIA, yedek/loglardan silme, herkese açık silme sayfası.
- [ ] Olay müdahale planı tatbik edildi; açık bildirim süreci.
- [ ] Mağaza veri güvenliği formları ve şifreleme beyanları.
- [ ] Yük testi, kaos/bağlantı kesintisi testi, çoklu sekme testi.
- [ ] Bağımlılık SBOM'u, lisans bildirimleri, tedarik zinciri güvenliği.
- [ ] Yayın sonrası izleme ve geri alma planı.

## 9. Kaynaklar

- [OpenE2EE dokümantasyonu](https://docs.open-e2ee.dev/) · [Tarayıcı tehdit modeli](https://docs.open-e2ee.dev/start/browser) · [Adaptör arayüzleri](https://docs.open-e2ee.dev/reference/adapters)
- [Signal: PQXDH](https://signal.org/docs/specifications/pqxdh/) · [X3DH](https://signal.org/docs/specifications/x3dh/) · [Double Ratchet](https://signal.org/docs/specifications/doubleratchet/)
- [KVKK](https://www.kvkk.gov.tr/) · [GDPR](https://gdpr-info.eu/)
- [WhatsApp Business API](https://business.whatsapp.com/products/business-platform)
