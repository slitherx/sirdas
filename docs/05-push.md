# İçeriksiz push bildirimleri

Bu belge, Sırdaş'ın push bildirim mimarisini, gizlilik sınırlarını ve kalan işleri açıklar.

> **Durum:** Sunucu tarafı ve mobil istemci kodu hazır; sunucu testleri gerçek HTTP + fake sağlayıcı ile geçti. Native iOS/Android push teslimi bu ortamda **çalıştırılmadı** (EAS proje kimliği, fiziksel cihaz ve native build gerekir). Expo web'de push sessizce devre dışıdır.

## 1. İlke: bildirim içerik taşımaz

E2EE'de sunucu mesajı göremez; bu nedenle "Alice: yarın 15:00'te buluşalım mı?" gibi bir bildirim üretemez. Sunucu yalnızca şunu bilir: alıcının bir cihazına yeni bir opak zarf geldi.

Push sağlayıcısına (Expo Push Service; ileride doğrudan FCM/APNs) giden yük:

```json
{
  "to": "ExponentPushToken[...]",
  "title": "Sırdaş",
  "body": "Yeni bir mesajınız var.",
  "data": { "type": "new_message", "envelopeId": "opak-zarf-uuid" },
  "sound": "default",
  "priority": "high",
  "channelId": "messages"
}
```

- Başlık/gövde **her zaman geneldir**.
- `data` yalnızca olay türü ve opak zarf kimliğini taşır; gönderen adı, mesaj metni, şifreli metin veya önizleme yoktur.
- Uygulama bildirimi alınca/tıklanınca `syncNow()` ile bekleyen zarfları REST'ten çeker, SDK ile çözer ve sohbette gösterir.
- Bildirim metnini cihaz, zarfı çözdükten sonra istenirse zenginleştirebilir; ilk sürümde genel metin bilinçli tercihtir.

## 2. Sunucu bileşenleri

### 2.1 Veritabanı

```sql
device_push_tokens(
  device_row_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  token TEXT NOT NULL,
  provider TEXT NOT NULL,
  updated_at TEXT NOT NULL
)
```

- Cihaz başına tek token tutulur (`ON CONFLICT(device_row_id) DO UPDATE`).
- Aynı token başka bir cihaza kaydedilirse eski cihazdan silinir (uygulama yeniden kurulumu/hesap değişimi).
- Cihaz yeniden kaydedilirse eski cihaz satırı ve token'ı cascade ile silinir.
- Çıkış (`POST /api/auth/logout`) o kullanıcının tüm push token'larını kaldırır.

### 2.2 Uç noktalar

| Yöntem | Yol | Yetki | Görev |
|---|---|---|---|
| `POST` | `/api/devices/me/push-token` | Bearer + etkin cihaz | `{ token: "ExponentPushToken[...]", provider: "expo" }` kaydet/güncelle |
| `DELETE` | `/api/devices/me/push-token` | Bearer + etkin cihaz | Bu cihazın push token'ını sil |

Token biçimi `ExpoPushToken[...]` veya `ExponentPushToken[...]` kabul edilir; provider şimdilik yalnızca `expo`. Yetkisiz istek 401, geçersiz gövde 400, cihaz değişmişse 409 döner.

### 2.3 Sağlayıcı soyutlaması (`apps/server/src/push.ts`)

```ts
interface PushProvider {
  send(messages: { token: string; data: PushNewMessageData }[]): Promise<PushSendResult>;
}
```

- `ExpoPushProvider`: `https://exp.host/--/api/v2/push/send` adresine 100'lük gruplar halinde POST atar; `EXPO_ACCESS_TOKEN` varsa `Authorization: Bearer ...` ekler; ticket sonuçlarını (`ok`/`error`) ve ağ/HTTP hatalarını sayar. Hata metinlerine token yazılmaz.
- `NoopPushProvider`: `PUSH_ENABLED=false` veya testlerde sessiz sağlayıcı.
- `sendNewMessagePush(store, provider, envelope)`: alıcı cihazın token'ını bulur; yoksa sağlayıcıyı çağırmaz; varsa içeriksiz yükü gönderir.

### 2.4 Mesaj gönderim akışı

`POST /api/messages` başarıyla zarfı kaydettikten sonra:

1. Alıcının etkin cihazına WebSocket bağlantısı varsa zarf oraya iletilir; **push gönderilmez**.
2. Alıcı çevrimiçi değilse `sendNewMessagePush` çağrılır. Push başarısız olsa bile mesaj 201 döner ve zarf bekleyen kuyrukta kalır.
3. Aynı `clientMessageId` ile tekrar gönderimde zarf zaten varsa push tekrarlanmaz.

**Bilinen sınır (ilk sürüm):** WebSocket bağlantısı açık ama uygulama arka plandaysa push gönderilmez. Push'un tek amacı çevrimdışı alıcıyı uyandırmaktır. İleride "bağlantı var ama uygulama uyuyor" ayrımı için varlık/ön plan sinyali eklenebilir.

## 3. Mobil bileşenler (`apps/mobile`)

### 3.1 Platforma özel modüller

- `src/lib/push.ts` (native): `expo-notifications`, `expo-device`, `expo-constants` kullanır.
- `src/lib/push.web.ts`: Expo web'de uzak push yoktur; aynı arayüzü sessizce sağlar. Metro web paketine native modülleri sokmaz.

### 3.2 Akış

1. **Bildirim işleyicisi:** Modül yüklenirken `setNotificationHandler` ayarlanır; uygulama öndeyken genel bildirim gösterilir.
2. **Kayıt (`registerPushToken`):** Fiziksel cihaz kontrolü → Android'de `messages` kanalı → izin isteği → EAS proje kimliği (`Constants.easConfig.projectId` veya `extra.eas.projectId`) → `getExpoPushTokenAsync({ projectId })` → `POST /api/devices/me/push-token`.
3. **Tetikleyici (`subscribePushEvents`):** Bildirim geldiğinde veya kullanıcı bildirime dokunduğunda `engineRef.current?.syncNow()` çağrılır.
4. **Çıkış:** `unregisterPushToken()` sunucudan token'ı siler; ardından logout ve yerel temizlik yapılır.
5. **Giriş/oturum yenileme:** `beginSession` her başarılı oturum kurulumunda token'ı yeniden kaydeder (token rotasyonu ve sunucudaki kaydın tazelenmesi için).

### 3.3 Gereksinimler

- **EAS proje kimliği:** `app.json` içinde `extra.eas.projectId` yoksa `registerPushToken()` sessizce `null` döner; uygulama push olmadan çalışmaya devam eder. Kurulum: `npx eas-cli init` (veya EAS projesi bağlayıp `eas.projectId`'yi ekleyin).
- **Development/release build:** Expo Go'da uzak push (özellikle Android SDK 53+) desteklenmez; `expo-notifications` config plugin'i ile development build gerekir.
- **Android bildirim kanalı:** `messages`, yüksek önem.
- **Sunucu:** `PUSH_ENABLED=true`, isteğe bağlı `EXPO_ACCESS_TOKEN`. Push güvenliği etkinse access token zorunludur.
- **Fiziksel cihaz:** Emülatör/simülatörde Expo push token alınamaz (`Device.isDevice` false).

> **Doğrulama eksikliği:** Mobil kod tip denetiminden geçti ve Expo web derlemesi push olmadan sorunsuz çalışıyor; ancak gerçek cihazda izin diyaloğu, token alma, sunucuya kayıt, bildirim teslimi ve dokunma ile senkronizasyon **test edilmedi**.

## 4. Testler

`apps/server/test/push.test.ts` (gerçek HTTP + fake provider):

1. Çevrimdışı alıcıya içeriksiz push gider; veri yükü yalnızca `type` + `envelopeId` içerir; şifreli metin/düz metin push'a girmez.
2. Alıcı WebSocket ile çevrimiçiyken push gönderilmez.
3. Token silindikten sonra push denenmez.
4. Yetkisiz istek 401; geçersiz token/provider 400; cihaz yeniden kaydedilince token cascade silinir.
5. `ExpoPushProvider`: genel başlık/gövde, doğru `Authorization` başlığı, ticket hata sayımı, ağ/HTTP hata sayımı.
6. Çıkış yalnızca o kullanıcının token'larını temizler.
7. Aynı token başka cihaza kaydedilince eski cihazdan taşınır.

Tarayıcı E2E'leri (web ve Expo web) push kaydı yapmaz; bu nedenle davranışları değişmez.

## 5. Gizlilik ve metadata

Push, E2EE iddiasını bozmaz ama yeni bir metadata yüzeyi ekler:

- Expo Push Service (veya FCM/APNs) **cihaz token'ını**, bildirimin zamanını, genel başlığı/gövdeyi ve `envelopeId`'yi görür.
- Sağlayıcı mesaj içeriğini, gönderen adını veya kişi listesini görmez.
- Sunucu zaten kime/ne zaman mesaj geldiğini bilir; push bunu üçüncü taraf altyapısına taşır. Aydınlatma metninde ve gizlilik politikasında belirtilmelidir.
- Push token'ları cihaz kaydına bağlıdır; çıkışta ve cihaz değişiminde temizlenir.

## 6. Üretim öncesi kalan işler

- [ ] Native cihazda uçtan uca doğrulama (izin, token, teslim, dokunma, arka plan/öldürülmüş uygulama).
- [ ] EAS proje kimliği ve imzalı development build; Android/iOS mağaza push yapılandırması.
- [ ] Push gönderimini işlem dışı kuyruğa/outbox'a almak (şu an istek isteğe bağlı bekler; sağlayıcı yavaşsa mesaj yanıtı gecikir).
- [ ] Expo ticket/receipt takibi ve `DeviceNotRegistered` token temizliği; tekrar deneme/geri çekilme politikası.
- [ ] Bildirime dokununca ilgili sohbete gitme (deep link) ve soğuk başlangıçta son yanıtı işleme.
- [ ] Uygulama arka plandayken ama WebSocket açıkken push gerekip gerekmediği kararı (varlık/ön plan sinyali).
- [ ] Push sağlayıcısı için sözleşme/veri işleme ve KVKK aydınlatması; gerekirse doğrudan FCM/APNs veya kendi gateway'iniz.
- [ ] Native push için güvenlik incelemesi: bildirim içeriği, kilit ekranı gizliliği, cihaz token'ı yetkilendirmesi.

## 7. API özeti

```http
POST /api/devices/me/push-token
Authorization: Bearer <access-token>
Content-Type: application/json

{ "token": "ExponentPushToken[...]", "provider": "expo" }
→ 200 { "ok": true, "updatedAt": "..." }

DELETE /api/devices/me/push-token
Authorization: Bearer <access-token>
→ 200 { "ok": true, "removed": 1 }
```
