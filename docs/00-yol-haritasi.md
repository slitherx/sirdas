# Yayınlanabilir ürüne giden yol haritası

**Hedef:** Yayınlanacak, WhatsApp tarzı, web + mobil istemcili ve uçtan uca şifreli (E2EE) bir mesajlaşma ürünü.  
**Mevcut durum:** Çalışan web dikey dilimi, kendi sunucumuz, gerçek E2EE, testler ve bu yol haritası. Ayrıca paylaşılan `client-core` ve Expo/React Native mobil iskeleti var; mobil istemci **Expo web çıktısında** iki hesaplı uçtan uca testi geçti. İçeriksiz push sunucu tarafı ve mobil Expo Notifications kodu eklendi (sunucu testleri fake sağlayıcıyla geçti). Tek kullanımlık prekey havuzu otomatik yenileniyor; parola onaylı hesap silme web + mobil arayüzde çalışıyor. E-posta bağlantılı şifre sıfırlama (web'de tam akış, mobilde talep) çalışıyor. E-posta doğrulama (üretimde varsayılan açık) web'de bağlantıyla otomatik, mobilde doğrulama paneli ve yeniden gönderimle çalışıyor. Çoklu cihazın ilk sürümü çalışıyor: bağlantı koduyla ikinci cihaz ekleme, alıcının tüm cihazlarına şifreli dağıtım, diğer cihazlara gönderilen kopya ve web'de cihaz yönetimi. Web'de güvenlik numarası doğrulaması ve kimlik değişimi uyarısı çalışıyor (doğrulama cihaz başına). Web'de şifreli görsel/dosya ekleri (AES-256-GCM, 16 MB, 30 gün saklama) gönderilip alınabiliyor; mobilde ekli mesaj yalnızca etiketle görünür. Native iOS/Android derlemesi, SQLCipher'ın cihazda doğrulanması ve push teslimi henüz doğrulanmadı.

> Süreler, 2–3 tam zamanlı geliştirici + yarı zamanlı tasarım/QA varsayımıyla **göstergesel** tahminlerdir; söz değildir. Tek geliştirici için kabaca 2–3 katını planlayın. Tam WhatsApp özellik eşdeğerliği birkaç yıllık bir üründür; E2EE'ye geçişin büyüklüğünü Meta'nın Messenger'ı E2EE'ye taşımasının yaklaşık 4,5 yıl sürdüğü örneğiyle kalibre edebilirsiniz ([OpenE2EE mimari notu](https://docs.open-e2ee.dev/learn/e2ee-architecture)).

---

## 1. Ürün ilkeleri (kararları bunlara göre verin)

1. **Düz metin sunucuya girmez.** Sunucu yalnızca opak zarf, açık anahtar, yönlendirme ve teslim metadata'sı taşır.
2. **Cihaz doğruluk kaynağıdır.** Geçmiş cihazda; sunucu yedek değildir. Yedekleme bilinçli bir ürün kararıdır ve kullanıcı anahtarı/escrow gerektirir.
3. **E2EE bir özellik değil, mimaridir.** Arama, bildirim metni, içerik moderasyonu, yedekleme ve bazı analitikler sunucuda çalışmaz; baştan yeniden tasarlanmalıdır.
4. **Hızlı davranmak için şifrelemeyi gevşetmeyin.** Önce 1:1 ve küçük kullanıcı kitlesiyle güvenilirliği kanıtlayın; özellikleri sonra ekleyin.
5. **Marka ve hukuk ayrı bir iştir.** "WhatsApp tarzı" işlevi kasteder; ad, logo, arayüz ve ikonlar kopyalanmaz.

---

## 2. Başlangıç noktamız (bu depoda tamamlanan)

- Web: kayıt/giriş, kişi listesi, birebir sohbet, mobil uyumlu arayüz.
- Sunucu: Fastify + SQLite; e-posta/şifre + scrypt; kısa ömürlü JWT + döndürülen refresh token; cihaz kaydı; prekey yükleme; **atomik tek kullanımlık prekey tüketimi**; bekleyen zarf kuyruğu; WebSocket; idempotent gönderim; teslim/okundu makbuzları; teslim sonrası şifreli metni silme.
- E2EE: OpenE2EE SDK 16.0.0 ile PQXDH + Double Ratchet + ML-KEM-1024. İlk mesaj 2.736 karakter; aynı oturumdaki yanıt 424 karakter.
- İstemci: cihaz kimliği ve oturumlar IndexedDB'de; düz metin geçmiş yalnızca cihazda; çıkışta temizlik; sayfa yenilemede oturum devamlılığı; cihaz değişince eski cihazı devre dışı bırakma.
- Doğrulama: 29 sunucu/entegrasyon testi; gerçek Chrome'da iki profilli web testi; mobil istemcinin Expo web çıktısıyla iki profilli uçtan uca testi; şifre sıfırlama, e-posta doğrulama, çoklu cihaz (üç Chrome bağlamı), güvenlik numarası (kimlik değişimi dahil) ve şifreli ek tarayıcı testleri; ağda ve sunucu veritabanında düz metin yok.
- Mobil: `@sirdas/client-core` (API, cihaz hazırlığı, Sinyal oturumu, mesajlaşma motoru) web + mobil ortak; `apps/mobile` Expo 58 iskeleti; native derleme doğrulanmadı.
- Push: cihaz başına Expo token'ı, çevrimdışı alıcıya içeriksiz bildirim (genel metin + zarf kimliği), çıkışta/cihaz değişiminde token temizliği; mobilde izin/token/senkronizasyon tetikleyicisi. Native cihaz teslimi doğrulanmadı.
- Prekey: tek kullanımlık EC/KEM havuzu düşük stokta otomatik tamamlanıyor (sunucu + `PreKeyMaintainer`); imzalı/son çare anahtarlara dokunulmuyor; gerçek SDK ile test edildi.
- Hesap: parola onaylı kalıcı hesap silme; sunucudaki zarflar, makbuzlar, cihazlar/prekey'ler, push token'ları, refresh token'lar ve kullanıcı siliniyor; açık oturumlara `account_deleted` gidiyor; web + mobil arayüz ve E2E testleri mevcut.
- Kimlik: e-posta bağlantılı şifre sıfırlama; 30 dk geçerli tek kullanımlık token, tüm refresh oturumlarının iptali, hesap varlığını sızdırmayan yanıt; SMTP/geliştirme e-posta sağlayıcısı; web'de tam akış, mobilde talep akışı. E-posta doğrulama; 24 saat geçerli tek kullanımlık bağlantı, doğrulanmamış hesapların girişinin reddi (üretimde varsayılan açık), web'de otomatik bağlantı işleme, mobilde panel + yeniden gönderim.
- Çoklu cihaz: kullanıcı başına en fazla 5 cihaz; bağlantı koduyla (kopyala-yapıştır, SDK cihaz aktarımı v2: ECDH + AES-256-GCM + HMAC) hesap kimliği aktarımı; cihaz başına prekey/registrationId/oturum; alıcının tüm cihazlarına ayrı zarf; gönderilen kopyanın diğer cihazlara iletilmesi; web'de cihaz listesi/uzaktan kaldırma; mobilde bağlama ekranı (onay yalnızca web'de). Geçmiş aktarımı, QR kamera ve mobil cihaz yönetimi yok.
- Güvenlik: SDK kompozit parmak iziyle kişi başına 60 haneli güvenlik numarası + 30 emoji; web'de doğrulama modalı ve kişi başına “doğrulandı” durumu (cihaz başına, kalıcı); kimlik değişince otomatik algılama (gönderim/gelen mesaj/güvenlik ekranı), “Numara değişti” başlığı ve uyarı bandı, doğrulamanın düşmesi; SDK kişi kimliği döndürmesi kabul edilerek mesajlaşma uyarı eşliğinde sürdürülür. QR tarama, cihazlar arası doğrulama senkronu ve mobil güvenlik ekranı yok.
- Medya: dosya baytları cihazda AES-256-GCM + rastgele 256 bit anahtar/96 bit nonce ile şifrelenir; anahtar, ad, MIME, boyut ve düz metin SHA-256'sı uçtan uca şifreli mesaj çerçevesinde taşınır. Sunucu yalnızca opak blob, boyut, şifreli metin SHA-256'sı ve ek kimliğini görür; indirme yetkisi mesaj gönderimiyle alıcı kullanıcıya verilir. Web'de görsel önizleme ve dosya indirme var; mobilde yalnızca etiket, medya deposu AsyncStorage/base64. 16 MB sınır, 30 gün sunucu saklama, parçalı yükleme/thumbnail/EXIF temizliği yok.

**Bu bir yayın değildir.** Eksikler için §5 ve [`02-guvenlik.md`](02-guvenlik.md).

---

## 3. Yol haritası özeti

| Faz | Odak | Göstergesel süre | Çıktı / kapı |
|---|---|---|---|
| **0. Dikey dilim** | Mimariyi ve E2EE'yi kanıtla | ✅ Tamamlandı | Web'de çalışan 1:1 şifreli sohbet |
| **1. Web MVP sertleştirme** | Gerçek kullanım için temel eksikler | 2–4 hafta (prekey ✅, hesap silme ✅, şifre sıfırlama ✅, e-posta doğrulama ✅, güvenlik numarası ✅, şifreli ekler ✅; telefon doğrulama ⏳) | Telefon doğrulama, CSP, gözlemlenebilirlik, CI; prekey yenileme, hesap silme, şifre sıfırlama, e-posta doğrulama, güvenlik numarası doğrulaması ve şifreli ekler tamamlandı |
| **2. Mobil** | iOS + Android, push | 4–8 hafta (iskelet ✅, push kodu ✅, native kısım ⏳) | Expo web doğrulaması ✅; push sunucu + mobil kodu ✅; native development build, SQLCipher cihaz testi, push teslimi, mağaza iç testi |
| **3. Çoklu cihaz + güven** | Aynı hesap web + mobil | 4–8 hafta (bağlama/kod ✅, dağıtım + canlı kopya ✅, cihaz yönetimi web ✅; QR/geçmiş aktarımı/güvenlik numarası/mobil cihaz yönetimi ⏳) | Kalan: geçmiş aktarımı, QR eşleştirme, mobil onay/cihaz yönetimi, güvenlik numarası ve kimlik değişimi uyarısı |
| **4. Gruplar + medya** | Ürünün "yeterli" hissi | 4–8 hafta | Sender-key grupları, şifreli ekler, önizleme, bildirimler |
| **5. Denetim + uyum + yayın** | Yayına hazırlık | 4–8 hafta (+ denetim takvimi) | Bağımsız denetim, KVKK/GDPR, mağaza paketleri, olay müdahalesi, kapalı beta |
| **6. Sonrası** | Farklılaştırıcı özellikler | Sürekli | Sesli/görüntülü arama, E2EE yedekleme, web/desktop seçenekleri, kurumsal özellikler |

**Gerçekçi toplam:** 1:1 + mobil + çoklu cihaz + push + denetim ile kontrollü bir kamu yayını **yaklaşık 6–10 ay**. Grup, medya ve arama eklendiğinde 9–15+ ay. Bu süreler ürün kapsamına, ekibe ve denetim bulgularına göre değişir.

---

## 4. Fazlar

### Faz 1 — Web MVP'yi sertleştirme (2–4 hafta)

Amaç: Kapalı beta kullanıcılarının güvenle kullanacağı, operasyonun ayakta tutabileceği bir sürüm.

- **Kimlik:** Telefon + SMS OTP veya e-posta doğrulama; şifre sıfırlama; oturum/cihaz listesi. SMS sağlayıcısı seçin (Twilio, Vonage, Netgsm vb.); SMS bombardımanı/numaralandırma saldırılarına karşı hız sınırı ve maliyet alarmı koyun.
- **Prekey yaşam döngüsü:** İstemcide periyodik yenileme (`createPreKeyUpload` ile yeni prekey'ler; sunucuda append), düşük stok uyarısı; sunucuda `getPreKeyCount` benzeri uç nokta. Bu yapılmazsa yeni oturumlar bir süre sonra yalnızca son çare KEM anahtarına düşer; ileri gizlilik zayıflar.
- **Hesap ve veri:** Uygulama içinden hesap silme (Apple ve Google için zorunluluk), cihazdan çıkış, veri saklama süresi, yedek politikası.
- **Web sertleştirme:** Üretimde CSP (`script-src 'self'`; analitik/session replay yasak), güvenlik başlıkları, HTTPS/HSTS, refresh token için `HttpOnly` çerez veya eşdeğer sıkı saklama, bağımlılık taraması, SRI/dependency pin.
- **Sunucu:** Yapılandırılmış loglarda gövde/şifreli metin yok; hata izleme (Sentry benzeri) düz metin içermeyecek şekilde kırmızıya boyanmış; metrikler ve alarmlar; yedekleme/geri yükleme testi; gizli anahtar yönetimi.
- **Test/CI:** Her PR'da test, tip kontrolü, tarayıcı E2E; yük testi (WebSocket bağlantı sayısı, mesaj gecikmesi); bağımlılık ve lisans taraması.

**Kapı:** Yeni kullanıcı SMS/e-posta doğrulamasıyla kaydolabiliyor; prekey'ler tükenmiyor; hesap silme çalışıyor; loglarda düz metin yok; E2E testleri CI'da.

### Faz 2 — Mobil (4–8 hafta)

Amaç: iOS + Android'de çalışan, web ile aynı şifreleme ilkelerine sahip uygulama.

- **Tamamlanan:** `packages/client-core` çıkarıldı; web aynı motora geçirildi ve regresyon testleri geçti. `apps/mobile` Expo 58 + RN 0.88 iskeleti; Expo web çıktısı iki hesaplı E2E testini geçti. Native SQLCipher/SecureStore adaptörleri ve platforma özel dosya ayırma yapıldı; tip denetimi geçti. İçeriksiz push sunucu tarafı (token kaydı, sağlayıcı soyutlaması, çevrimdışı gönderim, testler) ve mobil Expo Notifications entegrasyonu eklendi. Tek kullanımlık prekey havuzu otomatik yenileme (sunucu + istemci) eklendi ve gerçek SDK ile test edildi. Parola onaylı kalıcı hesap silme (sunucu + web/mobil arayüz) eklendi ve test edildi. E-posta bağlantılı şifre sıfırlama (sunucu + SMTP/geliştirme sağlayıcısı + web/mobil talep akışı) eklendi ve test edildi. E-posta doğrulama (sunucu + web'de otomatik bağlantı + mobil panel) eklendi ve test edildi. Çoklu cihaz (sunucu cihaz modeli + token bağlama, SDK cihaz aktarımıyla bağlama kodu, cihaz başına zarflama, gönderilen kopya senkronu, web cihaz yönetimi) eklendi ve gerçek Chrome'da üç bağlamlı E2E ile doğrulandı. Güvenlik numarası (60 hane + emoji), doğrulama durumu, kimlik değişimi uyarısı ve SDK kimlik döndürmesinin kabulü web'de eklendi; iki kullanıcılı E2E ile doğrulandı (mobil arayüz ve QR tarama yok). Şifreli ekler (AES-256-GCM, opak blob, indirme yetkisi, 16 MB, 30 gün) web'de gönderilip alınabiliyor; görsel önizleme ve dosya indirme E2E ile doğrulandı (mobil ek arayüzü yok).
- **Expo development build** (Expo Go değil): SDK'nın `expoStore()` deposu SQLCipher kullanır; anahtar iOS Keychain / Android Keystore'da tutulur. Gerekli paketler: `expo-secure-store`, `expo-sqlite`, `react-native-get-random-values` ve SDK. Ayrıntı: [`04-mobil.md`](04-mobil.md).
- **Paylaşılan çekirdek:** ✅ `client-core` mevcut. Sıradaki ayrıştırma: mobil geçmiş için AsyncStorage yerine şifreli SQLite.
- **Push:** ✅ Sunucu içeriksiz bildirim gönderimi (Expo Push Service üzerinden; sağlayıcı soyutlaması ileride FCM/APNs'e açık) ve mobil token/izin/tetikleyici kodu hazır. Kalan: native cihazda doğrulama, EAS proje kimliği, outbox/receipt takibi, `DeviceNotRegistered` token temizliği, derin bağlantı. iOS arka plan kısıtları nedeniyle teslim gecikmeleri test edilmeli; aramalar için VoIP push ayrı ve kısıtlı bir konudur.
- **Cihaz güvenliği:** Ekran görüntüsü engelleme (opsiyonel), biyometrik kilit (opsiyonel), panoya kopyalama uyarısı, günlüklerde içerik yok, cihaz yedeğinde SQLCipher anahtarının dışarı çıkmaması.
- **Test:** Expo web E2E ✅. Kalan: iOS Simulator + gerçek cihaz, Android emülatör + gerçek cihaz; web ↔ native çapraz mesajlaşma; uçak modu/çevrimdışı kuyruk; düşük pil/arka plan; Maestro/Detox E2E.
- **Mağaza hazırlığı:** Geliştirici hesapları, imzalama, EAS Build, TestFlight/Play internal testing, gizlilik etiketleri, şifreleme ihracat beyanı.

**Kapı:** Web↔mobil uçtan uca mesajlaşma; push ile uygulama kapalıyken bildirim; çevrimdışı kuyruk; mağaza iç testi; çökme oranı hedefi.

### Faz 3 — Çoklu cihaz ve güven (4–8 hafta)

Amaç: Aynı hesabın birden fazla cihazda (ör. web + telefon) güvenli biçimde kullanılması.

- **Cihaz bağlama (ilk sürüm ✅ / QR ⏳):** Birincil cihazdan ikincil cihaza hesap kimliğinin aktarılması. Kopyala-yapıştır bağlantı kodu + SDK cihaz aktarımı v2 (ECDH + AES-256-GCM + HMAC) ile çalışır; QR kamera ile eşleştirme ve mobil onay ekranı henüz yoktur. Ayrıntı: [`10-coklu-cihaz.md`](10-coklu-cihaz.md).
- **Kendine kopya/senkron (canlı ✅ / geçmiş ⏳):** Giden mesajlar kullanıcının diğer cihazlarına şifreli kopya olarak iletilir; cihaz ekleme/çıkarma ve cihaz başına anahtar yönetimi vardır. Bağlama öncesi mesaj geçmişi ve oturumlar yeni cihaza aktarılmaz.
- **Güvenlik numarası (web ✅ / QR, cihaz senkronu, mobil ⏳):** Kişi başına 60 haneli numara + emoji, “doğrulandı” durumu, kimlik değişiminde otomatik uyarı ve doğrulamanın düşmesi web'de çalışıyor. Kalan: QR kamera ile doğrulama, doğrulama durumunun bağlı cihazlara senkronu, sohbet listesi rozetleri, mobil ekran, daha katı gönderim engelleme politikası ve bağımsız denetim. Ayrıntı: [`11-guvenlik-numarasi.md`](11-guvenlik-numarasi.md).
- **Cihaz yönetimi (web ✅ / mobil ⏳):** Web'de cihaz listesi ve uzaktan kaldırma (refresh iptali + WS kapatma + zarfların silinmesi) vardır; mobilde cihaz listesi/onay ekranı henüz yoktur.
- **Relay stratejisi kararı:** Çoklu cihaz + gruplar için SDK'nın üst seviye `send`/relay semantiğine (Sesame, retry, grup durumu, sealed sender) geçmek gerekir. Ya SDK'nın **hosted relay**'i kullanılmalı ya da `SignalProtocolRelayServer` arayüzü tam uygulanmalıdır. Kendi düşük seviyeli taşımamızla çoklu cihaz/grup geliştirmek mümkün ama SDK'nın hazır çözdüğü sorunları yeniden yazmak demektir. **Bu karar Faz 2 sonunda verilmelidir.**

**Kapı:** İki cihaz aynı hesapta eşzamanlı çalışıyor; bir cihaz çıkınca diğerleri etkilenmiyor; kimlik değişimi kullanıcıya açıkça bildiriliyor; yeni cihaz eski mesajları yalnızca kullanıcı onayıyla alıyor.

### Faz 4 — Gruplar ve medya (4–8 hafta)

- **Gruplar:** Sender-key tabanlı grup şifrelemesi; üyelik değişikliklerinde anahtar döndürme; grup metaverisi (ad, avatar) için ayrı gizlilik kararı; yönetici/silme/davet akışları.
- **Medya:** Dosya/medya uçtan uca şifreli yüklenir; sunucu yalnızca şifreli blob tutar; istemcide küçültme/transkodlama, EXIF temizliği, şifreli küçük önizleme; boyut sınırı ve şifreli nesne için yetkilendirilmiş erişim.
- **Bağlantı önizlemeleri:** Sunucu URL'yi göremez; istemci oluşturur (ve hedef siteye metadata sızıntısını kullanıcıya açıklar).
- **Bildirimler:** Grup bildirimleri cihazda çözülüp oluşturulur.
- **Arama (opsiyonel, ayrı faz):** WebRTC + STUN/TURN; E2EE çağrı (Insertable Streams/SFrame vb.); maliyet ve karmaşıklık yüksek olduğundan önerilen ilk yayın kapsamında değildir.

**Kapı:** 3+ cihazlı grupta üye ekleme/çıkarma güvenli; medya yükleme boyut/süre sınırları; sunucuda düz medya yok; düşük bant genişliğinde kabul edilebilir performans.

### Faz 5 — Denetim, uyum ve yayın (4–8 hafta + denetim takvimi)

- **Bağımsız güvenlik denetimi:** Protokol entegrasyonu, prekey yönetimi, çoklu cihaz bağlama, istemci güvenliği, sunucu yetkilendirme, işletim güvenliği. Bulgular kapatılmadan kamu yayını yapılmamalı.
- **Sızma testi ve tehdit modeli gözden geçirmesi.**
- **KVKK/GDPR:** Aydınlatma metni, veri envanteri, saklama/silme politikası, veri işleyen sözleşmeleri (SMS/e-posta/push/hosting), yurt dışı aktarım, DPIA, veri sahibi talepleri, ihlal bildirimi. Hukuki danışmanlık alın.
- **Mağaza uyumu:** Gizlilik politikası, veri güvenliği formu, hesap silme, yaş sınırı, içerik moderasyonu/şikâyet, destek URL'si, şifreleme beyanı.
- **Moderasyon:** Sunucu içeriği göremez. Kullanıcı şikâyeti (iletme/ekran görüntüsü), engelleme, kötüye kullanım sinyalleri (hız, ilişki grafiği) ve yasal talepler için süreç tasarlayın. Çocuk güvenliği gibi yükümlülükler için ülkeye özel hukuki görüş gerekir.
- **Operasyon:** Olay müdahalesi, yedek/geri yükleme tatbikatı, anahtar rotasyonu, güvenlik açığı bildirim politikası, kullanım koşulları, SLA/iletişim.
- **Dağıtım:** Kontrollü kapalı beta → geniş beta → kademeli yayın; geri alma planı.

**Kapı (go/no-go):** Denetim kritik/yüksek bulguları kapatıldı; çoklu cihaz ve yedek politikası net; KVKK/GDPR onayı; mağaza incelemesi geçti; olay müdahale planı tatbik edildi; yük testi hedefleri karşılandı.

### Faz 6 — Sonrası

Sesli/görüntülü arama, E2EE yedekleme (kullanıcı anahtarı veya kurumsal escrow), web/desktop dağıtımı, iş hesapları, entegrasyonlar (botlar ayrı bir şifreleme üyesi olur), gelişmiş moderasyon, kurumsal denetim günlüğü. Her biri yeni bir tehdit modeli ve muhtemelen yeni bir denetim gerektirir.

---

## 5. E2EE ürün özelliklerini nasıl değiştirir?

| Özellik | Sunucu-öncelikli dünyada | E2EE'de | Öneri |
|---|---|---|---|
| Mesaj arama | Sunucuda tam metin | Sunucu göremez | Cihazda yerel dizin; cihazlar arası arama için şifreli senkron |
| Push bildirimi | Sunucu metni yazar | Sunucu metni bilmez | İçeriksiz push + cihazda çözme; iOS arka plan kısıtlarını test et |
| Bağlantı önizleme | Sunucu çeker | Sunucu URL'yi görmez | İstemci çeker, kullanıcıya metadata sızıntısını açıkla |
| Medya | Sunucu dönüştürür | Sunucu içeriği göremez | İstemcide şifrele/küçült; sunucu yalnızca opak blob |
| Moderasyon | İçerik taraması | İçerik görünmez | Kullanıcı şikâyeti + metadata sinyalleri + engelleme; hukuki uzmanlık |
| Yedekleme | Sunucu yedeği | Sunucu anahtar tutmamalı | Kullanıcı anahtarlı şifreli yedek veya açıkça belirtilen escrow; kayıp cihaz = kayıp geçmiş |
| Çoklu cihaz | Doğrudan DB paylaşımı | Cihazlar arası şifreli senkron | Sesame/cihaz bağlama; karmaşık ve zaman alıcı |
| Analitik | Olay/oturum kaydı | Web'de session replay düz metni kaydeder | Ürün metriklerini cihazda topla, anonim/opsiyonel gönder; **session replay ve üçüncü taraf script yasak** |
| Destek | "Kullanıcı olarak giriş yap" | Sunucu okuyamaz | Kullanıcı onaylı tanılama; içerik olmadan log; destek ekranı |

---

## 6. Ekip ve maliyet (göstergesel)

**Çekirdek ekip (2–4 kişi):**

- Mobil/istemci geliştirici (React Native/Expo ve web)
- Backend/platform (Fastify/Node, Postgres, WebSocket, mesajlaşma altyapısı)
- Kriptografi/güvenlik danışmanı (entegrasyon incelemesi, denetim koordinasyonu; yarı zamanlı olabilir)
- Ürün/tasarım (QA, arayüz, mağaza, içerik; yarı zamanlı)

**Maliyet kalemleri (2026 için kaba aralıklar; güncel teklif alın):**

- **SMS OTP:** Kullanıcı başına değişken maliyet; ülkeye ve sağlayıcıya göre büyük fark. Kullanıcı sayısı arttıkça ilk yılın en görünür değişken gideri olabilir. E-posta doğrulaması + cihaz doğrulaması ile maliyeti düşürün.
- **Sunucu/push:** Küçük beta için aylık onlarca–yüzlerce dolar (VPS + Postgres + Redis + alan adı + TLS + izleme); ölçekle artar. Push servisi ücretsizdir; asıl maliyet geliştirme ve operasyondur.
- **Yönetilen relay:** OpenE2EE Signal Protocol Relay fiyatlandırması sağlayıcıdan alınmalı ([fiyatlandırma](https://open-e2ee.dev/pricing)). Kendi relay'inizi çalıştırmak mühendislik maliyeti getirir.
- **Bağımsız denetim/sızma testi:** Kapsama göre tipik olarak on binlerce ABD doları mertebesinde; birkaç teklif alın. Bu, "yayınlanacak" bir E2EE ürününde ertelenmemesi gereken kalemdir.
- **Mağaza:** Apple Developer Program yıllık ücreti; Google Play tek seferlik kayıt ücreti (güncel tutarları doğrulayın).
- **Hukuk/KVKK:** Aydınlatma, sözleşmeler, DPIA ve gerekiyorsa yerel uyum danışmanlığı.
- **Marka:** Marka araştırması/tescil, alan adı, logo/tasarım.

---

## 7. Önerilen ilk 30 gün

| Hafta | İş |
|---|---|
| 1 | ✅ `client-core` ayrıştırması + Expo iskeleti + Expo web doğrulaması. Kalan: native development build smoke test; relay stratejisi kararı |
| 2 | ✅ Hesap silme + prekey yenileme + şifre sıfırlama + e-posta doğrulama + çoklu cihaz bağlama/dağıtım/cihaz yönetimi (web) + güvenlik numarası doğrulama/kimlik değişimi uyarısı (web) + şifreli ekler (web). Kalan: telefon doğrulama, düşük stok uyarısı |
| 3 | Çoklu cihaz geçmiş aktarımı, QR eşleştirme, mobil onay/cihaz yönetimi, mobil ek arayüzü/büyük dosya/nesne deposu, QR ile güvenlik numarası doğrulama ve cihaz senkronu; üretim web sertleştirmesi (CSP, çerez/token modeli, başlıklar), gizli anahtar yönetimi, gözlemlenebilirlik; CI'da tarayıcı E2E |
| 4 | Mobil push + arka plandan uyanma prototipi; web ↔ **native** ilk şifreli mesaj; kapalı beta hazırlığı; marka/hukuk danışmanlığı başlatma |

---

## 8. Karar noktaları

1. **Relay:** OpenE2EE hosted relay mi, kendi `SignalProtocolRelayServer` adaptörümüz mü? Gruplardan önce karar verin. 1:1 çoklu cihaz dağıtımı ve canlı gönderilen kopya, mevcut düşük seviyeli taşıma üzerinde kendi sunucumuzla çalışıyor; SDK relay'in Sesame/retry/grup yetenekleri kullanılmıyor.
2. **Web'in rolü:** Web E2EE'de sunucu, şifreleyen JavaScript'i her açılışta gönderir; bu yapısal olarak güvenilirliği sınırlar. Yüksek riskli kullanıcılar için mobil/desktop birincil olabilir; web'i kolaylık olarak konumlandırın veya bağımsız denetim + sıkı CSP ile destekleyin.
3. **Yedekleme:** Cihaz kaybında geçmiş kaybolsun mu, kullanıcı anahtarlı şifreli yedek mi, kurumsal escrow mu? Bu karar yayın öncesi verilmeli; sonradan eklemek güvenlik vaadini değiştirir.
4. **İlk yayın coğrafyası ve kapsamı:** Hangi ülkeler, hangi yaş sınırı, hangi özellikler? Yasal yükümlülükler ve SMS maliyetleri buna göre değişir.
5. **Çoklu cihaz geçmiş aktarımı:** Yeni cihaz eski mesajları görmüyor; WhatsApp alışkanlığı olan kullanıcılar için bu ciddi bir eksiktir. Şifreli geçmiş yedeği/aktarımı ve QR eşleştirme yayın öncesi eklenmelidir.

---

## 9. Kaynaklar

- OpenE2EE dokümantasyonu: [E2EE mimarisi](https://docs.open-e2ee.dev/learn/e2ee-architecture), [adaptör seçimi](https://docs.open-e2ee.dev/start/choosing-adapters), [tarayıcı tehdit modeli](https://docs.open-e2ee.dev/start/browser), [adaptör arayüzleri](https://docs.open-e2ee.dev/reference/adapters)
- Signal protokol belirtimleri: [PQXDH](https://signal.org/docs/specifications/pqxdh/), [X3DH](https://signal.org/docs/specifications/x3dh/), [Double Ratchet](https://signal.org/docs/specifications/doubleratchet/)
- WhatsApp Business API (resmi entegrasyon yolu): <https://business.whatsapp.com/products/business-platform>
- KVKK: <https://www.kvkk.gov.tr/> · GDPR: <https://gdpr-info.eu/>
