# Sırdaş — uçtan uca şifreli özel sohbet

> **Çalışma adı.** Yayın öncesi marka, alan adı ve marka tescili kontrolü yapılmalıdır.

Sırdaş, WhatsApp tarzı bir mesajlaşma uygulamasının **yayınlanabilir ilk temeli**: kendi sunucusu, web istemcisi ve gerçek uçtan uca şifreleme (E2EE). Bu depodaki sürüm bir **MVP dikey dilimidir**; üretim yayını için gereken açık kalemler aşağıda ve [`docs/`](docs/) altında dürüstçe listelenmiştir.

![Sırdaş sohbet ekranı](docs/screenshots/03-alice-sohbet.png)

## Şu an ne çalışıyor?

| Alan | Durum |
|---|---|
| Web istemcisi | ✅ Çalışıyor: kayıt/giriş, kişi listesi, sohbet, mobil uyumlu arayüz |
| Sunucu | ✅ Çalışıyor: Fastify + SQLite, e-posta/şifre, cihaz ve prekey kaydı, zarf kuyruğu, WebSocket, makbuzlar |
| Uçtan uca şifreleme | ✅ Çalışıyor: OpenE2EE SDK 16.0.0 ile **PQXDH + Double Ratchet + ML-KEM-1024** (post-kuantum) |
| Çevrimdışı teslim | ✅ Bekleyen zarflar; yeniden bağlanınca senkronizasyon |
| Teslim / okundu bilgisi | ✅ Sunucu üzerinden `seq` tabanlı makbuzlar; arayüzde tek/çift tik |
| Çoklu cihaz | ✅ Aynı hesap en fazla 5 cihazda: bağlantı koduyla yeni cihaz bağlama, cihaz listesi/uzaktan kaldırma, alıcının tüm cihazlarına şifreli dağıtım, diğer cihazlara gönderilen kopya senkronu. Geçmiş aktarımı yok |
| Güvenlik numarası | ✅ Kişi başına 60 haneli numara + 30 emoji (SDK kompozit parmak izi), “doğrulandı” durumu (yerel, kalıcı), kimlik değişiminde otomatik algılama + uyarı bandı + doğrulamanın düşmesi. Web arayüzü var; QR tarama ve mobil ekran yok |
| Şifreli ekler | ✅ Web'de şifreli görsel/dosya gönderimi: cihazda AES-256-GCM + SHA-256, opak blob, alıcıda otomatik indirme/çözme, görsel önizleme ve dosya indirme. 16 MB sınır, 30 gün saklama. Mobilde yalnızca etiket |
| Sayfa yenileme | ✅ Cihaz kimliği, şifreleme oturumları ve geçmiş korunur |
| Testler | ✅ 29 çekirdek/API/entegrasyon testi + gerçek Chrome'da web, mobil (Expo web), şifre sıfırlama, e-posta doğrulama, çoklu cihaz, güvenlik numarası ve şifreli ek tarayıcı testleri |
| Paylaşılan çekirdek | ✅ `@sirdas/client-core`: API, cihaz hazırlığı, Sinyal oturumu, mesajlaşma motoru web + mobil ortak |
| **Mobil uygulama** | 🟡 **Expo/React Native iskeleti çalışıyor**; Expo web çıktısında gerçek tarayıcıda doğrulandı. Native iOS/Android derlemesi henüz yok |
| Push bildirimleri | 🟡 Sunucu: içeriksiz push + token kaydı ✅ test edildi. Mobil: Expo Notifications kodu ✅; native cihazda teslim ⏳ doğrulanmadı |
| Prekey yenileme | ✅ Tek kullanımlık EC/KEM havuzu otomatik tamamlanıyor (sunucu + çekirdek; gerçek SDK ile test edildi). İmzalı/son çare anahtar rotasyonu ⏳ |
| Hesap silme | ✅ Parola onaylı kalıcı silme; sunucu verileri temizlenir, açık oturumlar kapatılır, web + mobil arayüz ve E2E testleri var |
| Şifre sıfırlama | ✅ E-posta bağlantılı, 30 dk geçerli, tek kullanımlık token; sıfırlamada tüm refresh oturumları iptal; web'de tam akış, mobilde talep akışı |
| E-posta doğrulama | ✅ 24 saat geçerli, tek kullanımlık bağlantı; doğrulanmamış hesap giriş yapamaz (üretimde varsayılan açık, geliştirmede kapalı); web'de otomatik doğrulama, mobilde panel + yeniden gönderim |
| Çoklu cihaz geçmiş aktarımı | ⏳ Yok (yeni cihaz yalnızca bağlandıktan sonraki mesajları alır; canlı gönderilen kopya senkronu var) |
| Grup, arama | ⏳ Yok |
| Mobil geçmiş deposu | 🟡 İlk iskelette AsyncStorage; üretim öncesi SQLite/şifreleme değerlendirilecek |

## Hızlı başlangıç

Gereksinim: **Node.js 22.18+** (Node 26.15 ile test edildi).

```powershell
cd sirdas
npm install
Copy-Item .env.example .env
npm run dev
```

- Web: <http://127.0.0.1:5173>
- API: <http://127.0.0.1:4000>

`npm run dev`, önce paylaşılan paketleri derler, sonra sunucuyu ve Vite geliştirme sunucusunu birlikte başlatır.

Mobil istemciyi bu ortamda Expo web çıktısıyla denemek için (ayrı terminal):

```powershell
npm run build:mobile:web
npm run preview:mobile:web   # http://127.0.0.1:4180
```

Native iOS/Android için `apps/mobile` dizininde `npx expo run:android` / `npx expo run:ios` gerekir; Java/Android SDK veya macOS/Xcode kurulu bir ortam şarttır.

İlk çalıştırmada cihaz başına şifreleme anahtarları üretilir (birkaç saniye sürebilir). Sunucu ilk kez `apps/server/data/sirdas.db` (veya `.env` içindeki `SIRDAS_DB`) altında bir SQLite veritabanı oluşturur.

### İki kullanıcıyla deneme

İki kişi arasındaki şifreli akışı görmek için:

1. Bir tarayıcı penceresinde **Alice** hesabı oluşturun (`alice@ornek.test` gibi).
2. Farklı bir tarayıcı profili veya **gizli pencere**de **Bob** hesabı oluşturun.
3. Alice'in kişi listesini yenileyin (kişi listesinin üstündeki yenile simgesi), Bob'a tıklayın ve mesaj yazın.
4. Bob'da okunmamış rozeti görünür; sohbeti açınca Alice tarafında çift mavi tik (okundu) oluşur.

> Aynı hesabı ikinci bir tarayıcıda açmak yeni bir **cihaz** ekler: girişten sonra çıkan bağlantı kodu, ilk cihazda **Cihazlar → + Yeni cihaz bağla** alanına yapıştırılır. Aynı tarayıcıda ikinci bir hesapla giriş yapmak ise o tarayıcıdaki önceki hesabın yerel durumunu temizler; diğer cihazlardaki oturumlar etkilenmez. Ayrıntı: [`docs/10-coklu-cihaz.md`](docs/10-coklu-cihaz.md).

## Testler

```powershell
npm test          # 29 test: çekirdek + API/güvenlik + push + prekey + hesap silme + şifre sıfırlama + e-posta doğrulama + cihaz bağlama + güvenlik numarası + şifreli ekler + gerçek SDK E2EE
npm run typecheck # tüm paketlerde TypeScript denetimi
npm run build     # paylaşılan paketler + sunucu + web + mobil (Expo web) çıktısı
```

Tarayıcı uçtan uca testi (gerçek Chrome, iki izole profil):

```powershell
# 1) Derleyip sunucuyu ve web önizlemesini başlatın
npm run build
npm run start:server
npm run preview -w @sirdas/web

# 2) Ayrı bir terminalde
npm run test:e2e
```

Test; kayıt, E2EE el sıkışması, karşılıklı mesajlar, teslim/okundu tikleri, sayfa yenileme sonrası devamlılık, mobil görünüm, ağ isteklerinde düz metin bulunmaması ve IndexedDB depolarını doğrular. Testi **temiz bir veritabanına** karşı çalıştırın (aynı görünen adla birden fazla kullanıcı, kişi seçimini belirsizleştirir). Chrome kurulu değilse `CHROME_PATH` ortam değişkeniyle yolunu belirtin. `playwright-core` tarayıcı indirmez; kurulu Chrome'u kullanır.

Mobil istemcinin (Expo web çıktısı) aynı senaryoyu doğrulayan testi:

```powershell
# 1) Mobil test API'si (ayrı veritabanı) ve statik sunucu
$env:PORT='4001'; $env:SIRDAS_DB='C:\mutlak\yol\sirdas\data\mobile-e2e.db'
$env:WEB_ORIGIN='http://127.0.0.1:4180'; npm run start:server
npm run preview:mobile:web

# 2) Ayrı terminalde (mobil paket EXPO_PUBLIC_API_URL=http://127.0.0.1:4001 ile derlenmiş olmalı)
npm run test:e2e:mobile
```

Ayrıntı ve ekran görüntüleri: [`docs/04-mobil.md`](docs/04-mobil.md).

Şifre sıfırlama E2E'si (`npm run test:e2e:reset`) API'nin `EMAIL_DEV_OUTBOX=true` ve `APP_PUBLIC_URL=http://127.0.0.1:4173` ile çalışmasını gerektirir; e-postadaki bağlantı geliştirme e-posta kutusundan okunur. Ayrıntı: [`docs/08-sifre-sifirlama.md`](docs/08-sifre-sifirlama.md).

E-posta doğrulama E2E'si (`npm run test:e2e:verify`) API'nin `REQUIRE_EMAIL_VERIFICATION=true`, `EMAIL_DEV_OUTBOX=true` ve `APP_PUBLIC_URL=http://127.0.0.1:4173` ile **temiz bir veritabanına** karşı çalışmasını gerektirir. Ayrıntı: [`docs/09-eposta-dogrulama.md`](docs/09-eposta-dogrulama.md).

Çoklu cihaz E2E'si (`npm run test:e2e:multi`) üç izole Chrome bağlamı kullanır (Alice'in iki cihazı + Bob) ve **temiz bir veritabanı** ister: yeni cihaz bağlama kodu, iki cihaza dağıtım, gönderilen kopya senkronu, uzaktan cihaz kaldırma ve kaldırılan cihazın erişiminin kesilmesi. Ayrıntı: [`docs/10-coklu-cihaz.md`](docs/10-coklu-cihaz.md).

Güvenlik numarası E2E'si (`npm run test:e2e:security`) iki kullanıcıyla çalışır: iki tarafta aynı 60 haneli numara, doğrulamanın sayfa yenilemesinde korunması, sunucuda kimlik değişince gönderimde otomatik algılama, uyarı bandı, yeni numaranın doğrulanması. Ayrıntı: [`docs/11-guvenlik-numarasi.md`](docs/11-guvenlik-numarasi.md).

Şifreli ek E2E'si (`npm run test:e2e:media`) Alice'in Bob'a PNG görsel ve metin dosyası göndermesini doğrular: görsel önizlenir, iki indirme de orijinal baytlarla birebir aynıdır; yükleme ve mesaj isteklerinde düz metin, dosya adı veya orijinal dosya baytı yoktur; yüklenen blob AES-GCM etiketi kadar büyümüştür. Ayrıntı: [`docs/12-sifreli-ekler.md`](docs/12-sifreli-ekler.md).

### Doğrulama kanıtı (son çalıştırma)

- Sunucu testleri: **29/29 geçti** (çekirdek UUID/token, API/güvenlik, içeriksiz push, prekey yenileme, hesap silme, şifre sıfırlama, e-posta doğrulama, cihaz bağlama, şifreli ekler, güvenlik numarası ve gerçek SDK E2EE).
- Web Chrome tarayıcı testi: **geçti**; 3 mesaj isteğinin tamamı yalnızca şifreli metin içeriyor.
- Mobil istemci (Expo web) tarayıcı testi: **geçti**; kayıt, karşılıklı şifreli mesajlar, okundu tikleri, yenileme sonrası devamlılık, 3/3 şifreli istek.
- Şifre sıfırlama tarayıcı testi: **geçti**; talep, e-posta bağlantısı, yeni şifre, eski parola/refresh oturumlarının reddi.
- E-posta doğrulama tarayıcı testi: **geçti**; kayıt sonrası oturum açılmadı, giriş 403 `EMAIL_NOT_VERIFIED`, yeniden gönderim eski bağlantıyı geçersiz kıldı, bağlantıyla oturum açıldı.
- Çoklu cihaz tarayıcı testi: **geçti**; bağlama koduyla ikinci cihaz eklendi, Alice 2. cihazdan gönderdiği mesaj Bob'a ulaştı ve Alice 1. cihazda giden kopya oluştu, Bob'un yanıtı iki cihaza da gitti, cihaz arayüzden kaldırıldı (kaldırılan cihaz 401/409 aldı), kalan cihaz çalışmaya devam etti.
- Güvenlik numarası tarayıcı testi: **geçti**; iki tarafta aynı 60 haneli numara ve emoji, doğrulama yenilemede korundu, sunucuda kimlik değişince uyarı bandı otomatik çıktı, yeni numara doğrulanınca bant kalktı.
- Şifreli ek tarayıcı testi: **geçti**; 160×100 PNG önizlendi, görsel ve `notlar.txt` indirmeleri orijinal baytlarla birebir eşleşti; yükleme/mesaj isteklerinde düz metin veya dosya adı yoktu.
- Zarf uzunlukları: ilk el sıkışma `2736` karakter; aynı oturumdaki yanıt `424`; yenileme sonrası mesaj `468` karakter.
- Sunucu veritabanı: teslimden sonra 3 zarfın tamamında `ciphertext` boş, yalnızca teslim/okundu metadata'sı var.
- Tarayıcı depoları: `signal-protocol-storage` (Sinyal protokolü durumu) ve `sirdas-local` (düz metin geçmiş, yalnızca cihazda).
- Ayrıntılar: [`docs/e2e-evidence.json`](docs/e2e-evidence.json), [`docs/mobile-e2e-evidence.json`](docs/mobile-e2e-evidence.json), [`docs/password-reset-e2e-evidence.json`](docs/password-reset-e2e-evidence.json), [`docs/email-verification-e2e-evidence.json`](docs/email-verification-e2e-evidence.json), [`docs/multi-device-e2e-evidence.json`](docs/multi-device-e2e-evidence.json), [`docs/security-number-e2e-evidence.json`](docs/security-number-e2e-evidence.json), [`docs/attachments-e2e-evidence.json`](docs/attachments-e2e-evidence.json), ekran görüntüleri: [`docs/screenshots/`](docs/screenshots/).

| Mobil giriş | Mobil sohbet |
|---|---|
| ![Mobil giriş](docs/screenshots/07-mobil-expo-giris.png) | ![Mobil sohbet](docs/screenshots/09-mobil-expo-alice.png) |

## Mimari

```
┌──────────────────────────────┐        ┌───────────────────────────────────┐
│ @sirdas/client-core (ortak)  │        │ @sirdas/client-core (ortak)       │
│  API, cihaz, Sinyal, motor   │        │  API, cihaz, Sinyal, motor        │
│  Web adaptörü + IndexedDB    │        │  Mobil adaptörü; native SQLCipher │
└──────────────┬───────────────┘        └───────────────┬───────────────────┘
               │ HTTPS REST + WSS (yalnızca opak zarf)   │
               ▼                                         ▼
      ┌─────────────────────────────────────────────────────────┐
      │ apps/server — Fastify + SQLite (üretimde Postgres)      │
      │ kimlik doğrulama, cihaz/prekey kaydı, zarf kuyruğu,     │
      │ teslim/okundu makbuzları, WebSocket                     │
      └─────────────────────────────────────────────────────────┘
```

- **Düz metin sunucuya hiç gitmez.** Sunucu; e-posta/oturum verisi, açık prekey paketleri, opak şifreli metin, teslim/okundu zamanı ve yönlendirme metadata'sı görür.
- **Cihaz kimliği ve oturumlar** tarayıcıda IndexedDB'de (SDK, kayıtları AES-256-GCM ile şifreler), düz metin geçmiş `sirdas-local` veritabanında tutulur; çıkışta silinir.
- **Şifreleme**: OpenE2EE SDK'nın düşük seviyeli `establishSession / encryptMessage / decryptMessage` API'leri. Prekey paketleri sunucudan gelir; tek kullanımlık prekey'ler SQLite işlemi içinde atomik tüketilir.
- **Taşıma katmanı** bu depoda bize ait; SDK'nın hosted relay'i veya tam `SignalProtocolRelayServer` adaptörü kullanılmıyor. Bunun sonuçları güvenlik/limitasyon dokümanındadır.

Ayrıntı: [`docs/01-mimari.md`](docs/01-mimari.md)

## Depo yapısı

```text
sirdas/
├─ apps/
│  ├─ server/          Fastify API + WebSocket + SQLite
│  ├─ web/             React 19 + Vite istemcisi
│  └─ mobile/          Expo / React Native istemcisi (native build bekliyor)
├─ packages/
│  ├─ client-core/     Platformdan bağımsız API/cihaz/Sinyal/mesajlaşma motoru
│  ├─ e2ee/            OpenE2EE SDK sarmalayıcıları (cihaz istemcisi, prekey üretimi)
│  └─ shared/          API DTO'ları ve sabitler
├─ e2e/                Gerçek Chrome ile web + mobil (Expo web) uçtan uca testleri
├─ docs/               Yol haritası, mimari, güvenlik, yayın, mobil planı
└─ data/               Yerel SQLite + test kanıtları (git dışı)
```

## Dokümantasyon

| Belge | İçerik |
|---|---|
| [`docs/00-yol-haritasi.md`](docs/00-yol-haritasi.md) | Yayınlanabilir ürüne giden aşamalar, süreler, ekip, E2EE'nin ürün özelliklerine etkisi, go/no-go kapıları |
| [`docs/01-mimari.md`](docs/01-mimari.md) | Bileşenler, API, veri modeli, anahtar yaşam döngüsü, akışlar, ölçekleme, mobil mimari |
| [`docs/02-guvenlik.md`](docs/02-guvenlik.md) | Tehdit modeli, korunanlar/korunmayanlar, bilinen açıklar, yayın öncesi güvenlik listesi, KVKK notları |
| [`docs/03-urun-ve-yayin.md`](docs/03-urun-ve-yayin.md) | Ürün kapsamı, mağaza yayın kontrol listesi, maliyet/ekip, yayın planı |
| [`docs/04-mobil.md`](docs/04-mobil.md) | Expo/SQLCipher planı, paylaşılan çekirdek, push ve test stratejisi |
| [`docs/05-push.md`](docs/05-push.md) | İçeriksiz push mimarisi, token yaşam döngüsü, metadata sınırları, kalan işler |
| [`docs/06-prekey.md`](docs/06-prekey.md) | Tek kullanımlık prekey havuzu, otomatik yenileme, testler ve kalan rotasyon işleri |
| [`docs/07-hesap-silme.md`](docs/07-hesap-silme.md) | Hesap silme akışı, silinen/silinmeyen veriler, testler ve kalan yükümlülükler |
| [`docs/08-sifre-sifirlama.md`](docs/08-sifre-sifirlama.md) | Şifre sıfırlama ve hesap kurtarma: e-posta sağlayıcısı, token güvenliği, testler, kalan işler |
| [`docs/09-eposta-dogrulama.md`](docs/09-eposta-dogrulama.md) | E-posta doğrulama: yapılandırma, akış, token güvenliği, testler, kalan işler |
| [`docs/10-coklu-cihaz.md`](docs/10-coklu-cihaz.md) | Çoklu cihaz: bağlama protokolü, dağıtım/senkron, cihaz yönetimi, token modeli, testler, sınırlar |
| [`docs/11-guvenlik-numarasi.md`](docs/11-guvenlik-numarasi.md) | Güvenlik numarası, doğrulama, kimlik değişimi uyarısı, testler ve sınırlar |
| [`docs/12-sifreli-ekler.md`](docs/12-sifreli-ekler.md) | Şifreli medya/dosya ekleri: kripto, sunucu yetkilendirmesi, arayüz, testler ve sınırlar |

## Bilinçli olarak henüz kapsam dışı

Telefon/SMS doğrulaması, **native iOS/Android mağaza derlemesi**, push bildirimlerinin fiziksel cihazda doğrulanması/EAS kurulumu, **çoklu cihaz geçmiş aktarımı / QR eşleştirme / mobil cihaz yönetimi**, grup sohbeti, **mobilde ek gönderme/indirme arayüzü, büyük dosya/nesne deposu, medya için ilerleme ve thumbnail**, sesli/görüntülü arama, imzalı prekey/son çare KEM rotasyonu, **QR ile güvenlik numarası doğrulama ve doğrulamanın cihazlar arası senkronu**, E2EE yedekleme, veri indirme/yedeklerden silme, moderasyon/şikâyet araçları, üretim ölçeklemesi ve **bağımsız güvenlik denetimi**.

Bu sürüm yayına hazır değildir. Yayın kapıları ve önerilen sıra için yol haritasına bakın.

## Güvenlik ve yasal uyarılar

- Bu depo bir güvenlik denetiminden geçmemiştir. Yayın öncesi bağımsız denetim ve sızma testi şarttır.
- OpenE2EE SDK, Signal Messenger LLC veya Signal Technology Foundation'a bağlı değildir; WhatsApp/Signal ile tel uyumluluğu yoktur. Ayrıntı: [OpenE2EE dokümantasyonu](https://docs.open-e2ee.dev/).
- WhatsApp'ın adı, logosu veya arayüzü birebir kopyalanmamalıdır. WhatsApp'a bağlanmanın resmi yolu [WhatsApp Business API](https://business.whatsapp.com/products/business-platform)'dir; gayriresmi istemciler hesap banına yol açar.
- KVKK/GDPR yükümlülükleri (aydınlatma, saklama, veri sahibi hakları, yurt dışı aktarım) yayın öncesi hukuki danışmanlıkla netleştirilmelidir.

## Lisans

Bu, yayıncı tarafından belirlenecek bir çalışma iskeletidir; proje için henüz bir lisans seçilmedi. Kullanılan üçüncü taraf bileşenlerin lisansları (OpenE2EE SDK: MIT/Apache-2.0; React, Fastify, Vite vb.) yayın öncesi gözden geçirilmeli ve bildirim dosyaları hazırlanmalıdır.
