# Mobil istemci (Expo / React Native)

> **Durum:** Expo iskeleti bu depoda ve **Expo web çıktısıyla gerçek Chrome'da iki hesaplı uçtan uca testi geçti.** Native iOS/Android derlemesi, SQLCipher deposunun cihazda çalışması ve push bildirimleri henüz doğrulanmadı. Bu ortamda Java/Android SDK ve macOS/Xcode yoktu.

## 0. Şu an depoda ne var?

| Parça | Durum |
|---|---|
| `apps/mobile` | Expo 58 + React Native 0.88 + TypeScript; giriş/kayıt, kişi listesi, sohbet, tikler, çıkış onayı, hata katmanları |
| `packages/client-core` | Web ve mobilin ortak kullandığı API istemcisi, cihaz hazırlığı, Sinyal oturum yöneticisi, mesajlaşma motoru |
| Native protokol deposu | `expoStore()` (SQLCipher) + SecureStore; kod tip denetiminden geçti, **cihazda çalıştırılmadı** |
| Web (Expo) protokol deposu | `indexedDbStore()`; testlerde kullanıldı |
| Token/cihaz sahipliği | Native: SecureStore; web: localStorage |
| Uygulama geçmişi | İlk iskelette AsyncStorage (düz metin, cihazda). Üretim öncesi SQLite/şifreleme değerlendirilmeli |
| Push bildirimleri | 🟡 Sunucu içeriksiz push + mobil Expo Notifications kodu hazır; native cihazda teslim ⏳ doğrulanmadı (§5) |
| Şifre sıfırlama | 🟡 Giriş ekranında “Şifremi unuttum” talep akışı ✅; e-postadaki bağlantı web uygulamasında açılıp sıfırlama orada tamamlanıyor. Mobil derin bağlantı yok |
| E-posta doğrulama | 🟡 Doğrulama gerektiğinde panel, e-posta bilgisi ve yeniden gönderim ✅; bağlantı web tarayıcısında açılıyor. Mobil derin bağlantı yok |
| Çoklu cihaz | 🟡 Bağlama ekranı ✅ (bağlantı kodunu gösterir, web'deki bağlı cihazdan onay bekler); motor cihaz başına şifreleme/dağıtımı destekler. Mobilde onay ekranı, cihaz listesi/kaldırma yok; native doğrulanmadı |
| Güvenlik numarası | 🟡 `client-core` güvenlik API'si (60 haneli numara, durum, kimlik değişimi algılama) mobilde derlenir; mobil sohbet ekranında güvenlik numarası/doğrulama arayüzü yok, doğrulama cihaz başına |
| Şifreli ekler | 🟡 Ekli mesajlar alınır, çözülür ve cihazda saklanır; sohbette `📎 ad · durum` etiketi görünür. Mobilde dosya seçme, gönderme, önizleme ve indirme arayüzü yok; medya deposu AsyncStorage/base64 ile sınırlı |
| Native derleme | ⏳ Henüz yapılmadı; komutlar §3 |

**Doğrulama (Expo web):** kayıt, cihaz/prekey kurulumu, Alice → Bob şifreli mesaj (2.736 karakter), Bob → Alice yanıt (424), yenileme sonrası mesaj (468), okunmamış rozeti, teslim/okundu tikleri, sayfa yenileme sonrası oturum ve geçmiş devamlılığı. 3/3 mesaj isteğinde düz metin yok; sunucuda teslim sonrası `ciphertext` boş. Ekran görüntüleri: [`screenshots/07-mobil-expo-giris.png`](screenshots/07-mobil-expo-giris.png), [`09-mobil-expo-alice.png`](screenshots/09-mobil-expo-alice.png), [`10-mobil-expo-liste.png`](screenshots/10-mobil-expo-liste.png). Kanıt: [`mobile-e2e-evidence.json`](mobile-e2e-evidence.json).

## 1. Neden Expo + OpenE2EE SDK?

- Web ve mobil aynı TypeScript ekosistemini, aynı API sözleşmesini ve aynı E2EE SDK'sını paylaşır.
- SDK'nın Expo deposu (`expoStore()`) SQLCipher ile şifrelenmiş yerel SQLite kullanır; veritabanı anahtarı iOS Keychain / Android Keystore'da saklanır.
- **Expo Go kullanılamaz.** SQLCipher yerel modül gerektirir; **development build** veya release build şarttır ([SDK Expo notları](https://docs.open-e2ee.dev/start/expo)).
- Flutter'ın resmi `libsignal` paketi OpenE2EE SDK'sıyla tel uyumlu değildir; web ile aynı protokolü paylaşmak için Flutter'a geçilmedi.

## 2. Depo yapısı

```text
apps/
  mobile/
    App.tsx                  Oturum yaşam döngüsü, güvenli alan, durum ekranları
    src/lib/mobile.ts        API, Sinyal yöneticisi, motor fabrikası, AppState görünürlüğü
    src/lib/signal-storage.ts / .web.ts   Platforma özel protokol deposu (SQLCipher / IndexedDB)
    src/lib/secure-store.ts / .web.ts     Platforma özel token/owner deposu
    src/lib/message-store.ts AsyncStorage tabanlı yerel geçmiş
    src/ui/AuthScreen.tsx    Giriş/kayıt
    src/ui/ChatScreen.tsx    Kişi listesi + sohbet
    src/ui/theme.ts          Renkler, avatar tonları, tarih/saat yardımcıları
  web/                       React + Vite
  server/                    Fastify
packages/
  client-core/               Platformdan bağımsız mesajlaşma çekirdeği
  e2ee/                      SDK sarmalayıcıları
  shared/                    DTO'lar
```

`client-core` şu arayüzleri dışarıdan alır: `ApiClient`, `AsyncKeyValueStore` (token/owner), `MessageStore` (geçmiş), `SignalSessionManager`, `createSocket`, `isVisible`, `subscribeVisibility`, `generateId`. Web ve mobil adaptörleri yalnızca bu yuvaları doldurur.

## 3. Çalıştırma

### Expo web (bu ortamda doğrulanan yol)

```powershell
# Depo kökünde
npm install
npm run build:packages
npm run build:mobile:web        # apps/mobile/dist
npm run preview:mobile:web      # http://127.0.0.1:4180
```

Expo web varsayılan olarak API'yi `http://127.0.0.1:4000` kabul eder. Farklı bir API için derlemeden önce `EXPO_PUBLIC_API_URL` ayarlayın:

```powershell
$env:EXPO_PUBLIC_API_URL='http://127.0.0.1:4001'
npm run build:mobile:web
```

Sunucunun `WEB_ORIGIN` listesi mobil web origin'ini (varsayılan 4180) içermelidir.

### Native (cihaz/emülatör)

```powershell
cd apps/mobile
npx expo run:android   # Java + Android SDK gerekir
npx expo run:ios       # macOS + Xcode gerekir
```

- Android emülatöründe API tabanı otomatik olarak `http://10.0.2.2:4000` kullanılır.
- iOS simülatöründe `http://127.0.0.1:4000`.
- **Fiziksel cihazda** `EXPO_PUBLIC_API_URL=http://<bilgisayar-LAN-IP>:4000` ayarlayın; sunucuyu `HOST=0.0.0.0` ile başlatın ve güvenlik duvarına izin verin.
- Development build için `npx expo install` ile uyumlu sürümleri doğrulayın; native modüller (expo-sqlite SQLCipher, SecureStore) bu build'de yer almalıdır.

> **Native doğrulama eksikliği:** SQLCipher deposu, SecureStore ve `deleteDatabaseAsync` ile kasa temizliği kodda var ve tip denetiminden geçiyor; ancak gerçek iOS/Android cihazda çalıştırılmadı. İlk native build'de özellikle: (a) `expoStore()` açılışı, (b) uygulama yeniden başlatma sonrası oturum devamlılığı, (c) çıkışta DB/kasa temizliği, (d) kimlik değişimi senaryosu test edilmelidir.

## 4. Platform adaptörleri ve önemli ayrıntılar

- **Rastgelelik:** `index.ts` ilk satırda `react-native-get-random-values` yükler. Hermes'te `crypto.getRandomValues` olmadan SDK çalışmaz.
- **Token/owner:** Native'de `expo-secure-store`; web'de localStorage. Anahtarlar `sirdas.tokens` ve `sirdas.owner`.
- **Protokol deposu:** `src/lib/signal-storage.ts` native'de `expoStore()`, `.web.ts` web'de `indexedDbStore()`. Metro platform uzantılarını kullanır; native modüller web paketine girmez.
- **Yerel protokol deposunu silme (native):** SDK 16.0.0'ın Expo deposu `open-e2ee-signal-protocol.db` dosyasını ve `signal_protocol_sqlite_key.<ad>` / `signal_protocol_sqlite_pending_key.<ad>` kasalarını kullanır. `deleteSignalStorage` bunları siler. Bu adlar SDK sürümüne bağlıdır; **SDK yükseltmesinde yeniden test edilmelidir.** Alternatif olarak SDK'nın `resetExpoStore()` API'si kullanılabilir (açık bir depo döndürdüğü için yöneticiyle entegrasyon gerekir).
- **Geçmiş:** `mobileMessageStore` AsyncStorage'da `sirdas.messages.v1` ve `sirdas.meta.v1` anahtarlarını kullanır; yazımları sıraya alır. Düz metin olduğu için cihaz şifrelemesi ve uygulama kilidi önerilir; büyük geçmişler için SQLite'a taşınmalıdır.
- **Görünürlük:** `AppState` ile `isVisible` yönetilir; sohbet açık ve uygulama öndeyken gelen mesajlar okundu sayılır.
- **WebSocket:** Global `WebSocket`; bilet REST üzerinden alınır, `SocketLike` arayüzüne uyarlanır.
- **Görsel:** `SafeAreaProvider`, `StatusBar` (expo-status-bar), koyu tema. Web'de maksimum 560 px genişliğinde telefon benzeri çerçeve.
- **StrictMode yok:** Sinyal deposu tekildir; çift mount riski nedeniyle bilinçli olarak kullanılmaz (web ile aynı karar).

## 5. Push bildirimleri (sunucu + istemci kodu hazır)

Ayrıntılı mimari: [`05-push.md`](05-push.md).

**İlke:** Sunucu içerik göndermez. Yalnızca genel "Yeni bir mesajınız var." metni ve `{ type: 'new_message', envelopeId }` verisi yollar; uygulama uyanınca zarfı SDK ile çözer.

**Mevcut kod:**

- `src/lib/push.ts` (native): `expo-notifications` + `expo-device` + `expo-constants`. Android'de `messages` kanalı, izin isteği, EAS proje kimliğiyle `getExpoPushTokenAsync`, `POST /api/devices/me/push-token`.
- `src/lib/push.web.ts`: Expo web'de sessiz no-op; native modüller web paketine girmez.
- `App.tsx`: oturum kurulunca token kaydı; bildirim geldiğinde/dokunulduğunda `engine.syncNow()`; çıkışta token silme.
- Sunucu: `POST/DELETE /api/devices/me/push-token`, zarf kaydedilince alıcı çevrimiçi değilse `ExpoPushProvider` ile içeriksiz gönderim (bkz. [`05-push.md`](05-push.md)).

**Native'de çalıştırmak için gerekenler:**

1. EAS projesi: `npx eas-cli init` veya `app.json` içine `extra.eas.projectId` ekleyin. Proje kimliği yoksa `registerPushToken()` sessizce null döner; uygulama push'suz çalışır.
2. Development veya release build: Expo Go'da uzak push desteklenmez.
3. Fiziksel cihaz: emülatör/simülatörde Expo push token alınamaz.
4. Sunucu: `PUSH_ENABLED=true`; Expo push güvenliği etkinse `EXPO_ACCESS_TOKEN`.

**Bilinen sınırlar:** Native cihazda izin/token/teslim/dokunma henüz doğrulanmadı; push yalnızca WebSocket bağlantısı yokken gönderilir; gönderim istek içinde bekler; receipt takibi ve `DeviceNotRegistered` temizliği yoktur; bildirime dokununca ilgili sohbete doğrudan gitme yoktur (önce senkronizasyon). iOS arka plan kısıtları nedeniyle teslim gecikebilir. VoIP push (arama) V1 kapsamı dışıdır.

## 6. Güvenlik ve veri

- Protokol anahtarları/oturumları native'de SQLCipher + SecureStore'da. Uygulama geçmişi şu an AsyncStorage'da düz metin; **üretim öncesi** şifreli SQLite veya en azından cihaz şifrelemesi + uygulama kilidi (biyometrik) önerilir.
- Android yedekleme kurallarından özel anahtarlar/DB hariç tutulmalı (`allowBackup`/`fullBackupContent`, iOS `NSURLIsExcludedFromBackupKey`).
- Ekran görüntüsü engelleme (Android `FLAG_SECURE`, iOS ekran kaydı algılama) isteğe bağlı; kullanıcı deneyimiyle dengelenmeli.
- Günlüklerde asla düz metin, şifreli metin, özel anahtar, token yok; çökme raporlayıcı kırmızıya boyalı.
- Sertifika sabitleme operasyonel riskleriyle birlikte değerlendirilebilir.
- Kök/jailbreak algılama yalnızca sinyal olarak kullanılmalı; güvenlik sınırı olarak değil.
- Web ile aynı kurallar: üçüncü taraf analitik/session replay yok.

## 7. Test ve doğrulama

### Şu an yapılanlar

- `npm run typecheck -w @sirdas/mobile` — TypeScript 7 ile temiz.
- `npm run export:web -w @sirdas/mobile` — Metro paketi (627 modül) başarılı.
- `node e2e/mobile-web-test.mjs` — iki izole Chrome profili, 390×844 viewport; tüm adımlar geçti; konsol hatası yok.
- Paylaşılan çekirdek testleri: `randomUuidV4` RFC 4122 biçimi ve `createTokenStore`; bunlar web ve mobil testleri öncesi bulunan UUID hatasını yakaladı.

### Native kabul kriterleri (henüz yapılmadı)

- [ ] `npx expo run:android` / `run:ios` başarılı; uygulama açılıyor.
- [ ] `expoStore()` SQLCipher olarak açılıyor; anahtar SecureStore'da.
- [ ] Kayıt/giriş, cihaz kaydı, prekey yükleme web ile aynı sunucuya çalışıyor.
- [ ] Web ↔ iOS/Android karşılıklı şifreli metin; çevrimdışı kuyruk; teslim/okundu.
- [ ] Uygulama kapatılıp açılınca oturum ve geçmiş korunuyor.
- [ ] Çıkışta DB/kasa temizliği çalışıyor; aynı cihazda başka hesaba geçilebiliyor.
- [ ] Cihaz değişince eski cihaz uyarı alıyor; kimlik değişimi algılanıyor.
- [ ] Loglarda düz metin yok; çökme raporları temiz.
- [ ] Push: uygulama kapalıyken içeriksiz bildirim geliyor; açınca mesaj çözülüyor.
- [ ] TestFlight / Play internal build çalışıyor.

## 8. Sonraki adımlar (öncelik sırasıyla)

1. **Native build smoke test:** Android emülatör ve iOS simülatörde açılış; SQLCipher deposu ve kalıcılık; çıkış temizliği.
2. **Geçmiş deposu:** AsyncStorage'dan `expo-sqlite` tabanlı, tercihen şifreli geçmişe geçiş; büyük geçmiş ve arama için.
3. **Push:** native cihazda doğrulama, EAS proje kimliği, gönderim kuyruğu/receipt takibi, derin bağlantı; ileride doğrudan FCM/APNs değerlendirmesi.
4. **Cihaz bağlama (çoklu cihaz):** İlk sürüm ✅ — bağlama ekranı kodu gösterir ve web'deki bağlı cihazdan onay bekler; cihaz başına oturum/prekey ve gönderilen kopya ortak `client-core` ile çalışır. Kalan: mobilde onay ekranı (başka bir mobil cihazı bağlama), cihaz listesi/kaldırma, QR tarama, şifreli geçmiş aktarımı, native doğrulama (bkz. [`10-coklu-cihaz.md`](10-coklu-cihaz.md)). Güvenlik numarası doğrulaması ve kimlik değişimi uyarısı web'de çalışıyor ([`11-guvenlik-numarasi.md`](11-guvenlik-numarasi.md)); mobil güvenlik ekranı yok.
5. **Mağaza:** ikon/splash, imzalama, EAS Build/Submit, gizlilik etiketleri, hesap silme, şifreleme beyanı.

## 9. Bilinen zorluklar

1. **Native doğrulama:** Bu ortamda Java/Android SDK/macOS yoktu; en büyük açık kalem native build ve SQLCipher'ın cihazda doğrulanmasıdır.
2. **Arka plan/push:** iOS kısıtları E2EE bildirimlerini zorlaştırır; içeriksiz push + uygulama açılınca çözme en güvenli başlangıçtır.
3. **SDK iç adları:** Native depo silme, SDK 16.0.0'ın dosya/kasa adlarına bağlıdır; SDK yükseltmesinde test gerekir.
4. **Çoklu cihaz:** `deviceId` 2–5 için hesap kimliğinin aktarılması gerekir; kopyala-yapıştır bağlantı kodu ve SDK cihaz aktarımı v2 ile web'de çalışıyor. Mobilde onay/cihaz yönetimi ve native derleme doğrulaması eksik; QR kamera ve geçmiş aktarımı yoktur.
5. **Mağaza:** E2EE anlatımı, veri güvenliği formları, hesap silme ve şifreleme beyanı dikkatli hazırlanmalıdır.
*** End Patch
