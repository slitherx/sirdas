# Hesap silme ve cihaz verisi temizliği

> **Durum:** Sunucu uç noktası, web ve mobil (Expo web) arayüz akışı eklendi. Sunucu testleri ve iki tarayıcı E2E'si hesap silmeyi doğruluyor. Native iOS/Android derlemesi henüz yapılmadı; mağaza yayını için gerekli diğer hesap araçları (veri indirme, telefon doğrulamalı yeniden kimlik doğrulama vb.) henüz yok.

## 1. Akış

1. **Tetikleme**
   - Web: kişi listesi altbilgisindeki **Hesabı sil** bağlantısı.
   - Mobil: çıkış onay modalındaki **Hesabımı kalıcı olarak sil** bağlantısı.
2. **Onay modalı:** Geri alınamazlık uyarısı, sunucuda ve bu cihazda silinecekler, karşı taraftaki yerel kopyaların silinemeyeceği bilgisi ve parola alanı.
3. **İstek:** `POST /api/account/delete` + Bearer token + `{ password }`.
4. **Sunucu doğrulaması:** Parola scrypt ile doğrulanır. Yanlışsa 401 `INVALID_PASSWORD`; hiçbir veri silinmez, oturum devam eder.
5. **Silme işlemi (tek transaction):**
   - Kullanıcının gönderdiği veya aldığı tüm zarflar,
   - Bu zarflara ait makbuz olayları + kullanıcının gönderdiği makbuz olayları,
   - Cihazlar (prekey havuzları ve push token'ları `ON DELETE CASCADE`),
   - Refresh token'lar ve kullanıcı satırı.
6. **Gerçek zamanlı bildirim:** Kullanıcının açık WebSocket bağlantılarına `account_deleted` olayı gider ve bağlantılar `4002 ACCOUNT_DELETED` ile kapatılır.
7. **İstemci temizliği:** İstemci token'ları temizler, motoru durdurur, Sinyal deposunu (IndexedDB/SQLCipher), yerel sohbet geçmişini ve cihaz sahipliği kaydını siler; giriş ekranına döner.
8. **Sonuç:** Aynı e-posta/parola ile giriş 401 döner; mevcut erişim ve refresh token'ları geçersizdir.

## 2. API

```http
POST /api/account/delete
Authorization: Bearer <access-token>
Content-Type: application/json

{ "password": "..." }

→ 200 { "ok": true, "envelopesDeleted": 2, "devicesDeleted": 1 }
→ 400 VALIDATION_ERROR
→ 401 UNAUTHORIZED | INVALID_PASSWORD
```

- Hız sınırı: auth uç noktalarıyla aynı (20/dk/IP).
- Gelecekte telefon/OTP veya OAuth eklenirse parola yerine taze bir yeniden kimlik doğrulama (re-auth) gerekir.

## 3. Silinenler ve silinmeyenler

### Sunucudan silinenler

- Kullanıcı satırı, e-posta, görünen ad, parola karması.
- Refresh token'lar ve erişim token'ının geçerliliği (kullanıcı artık yok).
- Cihaz kayıtları, açık kimlik/prekey'ler, push token'ları.
- Kullanıcıyla ilgili tüm zarflar (gönderen veya alıcı) ve ilgili makbuz olayları.

### Silinmeyenler / sınırlar

- **Karşı taraf cihazlarındaki yerel geçmiş:** E2EE nedeniyle sunucu bu kopyaları silemez. Alıcı daha önce mesajı teslim alıp yerel geçmişe yazdıysa orada kalır. Arayüz bunu açıkça belirtir.
- **Kullanıcının diğer cihazları:** Hesap silme kullanıcının **tüm cihazlarını** (en fazla 5) sunucudan kaldırır; açık WebSocket'lerin tümüne `account_deleted` gidip kapatılır. Ancak diğer cihazların yerel geçmişi/anahtarları çevrimdışıysa kendiliğinden silinmez; o cihazlarda çıkış yapılması gerekir. Uzaktan yerel silme henüz yoktur.
- **Yedekler ve günlükler:** Üretimde yedeklerden silme süresi, log saklama ve yasal saklama yükümlülükleri tanımlanmalıdır. Bu MVP'de yedekleme altyapısı yoktur.
- **Push sağlayıcısı:** Expo/FCM/APNs tarafındaki token kaydı sağlayıcıda kalabilir; sunucu artık o token'a gönderim yapmaz. Sağlayıcı tarafındaki temizlik garanti edilemez.
- **Üçüncü taraf kopyaları:** Kullanıcının ekran görüntüleri, yönlendirdiği mesajlar vb. silinemez.

## 4. Arayüz

- Web: kişi listesi altbilgisindeki **Hesabı sil** → onay modalı → parola → giriş ekranı.
- Mobil: çıkış modalı → **Hesabımı kalıcı olarak sil** → onay modalı → parola → giriş ekranı.
- Yanlış parolada modal açık kalır ve sunucunun döndürdüğü hata gösterilir; mevcut oturum bozulmaz.
- İşlem sırasında butonlar devre dışı kalır ("Siliniyor…").

## 5. Testler

`apps/server/test/account-delete.test.ts`:

1. Yetkisiz istek 401; eksik gövde 400; yanlış parola 401 `INVALID_PASSWORD` ve hesap silinmez.
2. Doğru parola: hesap silinir; aynı token ile `/api/me` 401.
3. Kapsamlı silme: iki yönlü mesajlar, makbuz olayları, push token'ları, cihaz/prekey'ler, refresh token'lar temizlenir; diğer kullanıcının hesabı, cihazı, push token'ı, refresh token'ı korunur.
4. Açık WebSocket'e `account_deleted` olayı gider.
5. Silinen kullanıcı ile giriş, refresh ve `/api/me` 401; diğer kullanıcı çalışmaya devam eder.

Tarayıcı E2E'leri (`e2e/browser-test.mjs`, `e2e/mobile-web-test.mjs`):

- Web Alice ve mobil Bob hesaplarını arayüz üzerinden siler; giriş ekranına dönüş doğrulanır.
- Silme sonrası Node tarafından API girişi denenir ve 401 beklenir (tarayıcı konsolunda beklenen hata oluşmasın diye).
- Kanıt dosyalarında `accountDeleted: true`.

## 6. Yayın öncesi kalan işler

- [ ] Telefon/OTP veya OAuth eklendiğinde parola yerine taze re-auth akışı.
- [ ] Hesap silmeden önce veri indirme (veri taşınabilirliği) ve silme gecikmesi/geri alma (varsa) politikası.
- [ ] Yedeklerden silme (backup retention) ve loglardaki kişisel verilerin temizlenmesi.
- [x] Çoklu cihazda tüm cihazlara hesap silme sinyali (açık WebSocket'lere `account_deleted`). Kalan: çevrimdışı cihazlarda uzaktan yerel veri silme/çıkış.
- [ ] Mağaza gereksinimi olan herkese açık hesap silme sayfası/URL'si ve uygulama içi akışın mağaza incelemesinde gösterilmesi.
- [ ] Kötüye kullanım/hız sınırı ve silme işlemi denetim kaydı (içerik olmadan).
- [ ] Yasal saklama yükümlülükleriyle çelişen durumlar için hukuki süreç.
- [ ] Native iOS/Android'de silme akışının cihaz testi.
