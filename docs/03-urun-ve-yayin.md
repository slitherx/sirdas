# Ürün kapsamı ve yayın planı

Bu belge, "yayınlanacak" bir ürün için ürün kararlarını, mağaza/operasyon kontrol listesini ve lansman sırasını toplar. Teknik zaman çizelgesi [`00-yol-haritasi.md`](00-yol-haritasi.md), güvenlik kapıları [`02-guvenlik.md`](02-guvenlik.md) altındadır.

## 1. Ürün tanımı

**Tek cümle:** Sırdaş, mesajlarını cihazında uçtan uca şifreleyen, sunucusunun içeriği göremediği, web ve mobilde çalışan özel bir mesajlaşma uygulamasıdır.

**Hedef kullanıcı:** Gizliliğine önem veren bireyler; ileride küçük ekipler/kurumlar (ayrı bir kurumsal teklif).

**Farklılaştırıcı vaat:** "Sohbetiniz sadece sizin." Bunu pazarlama sloganı olarak kullanmak için teknik olarak kanıtlanabilir, denetlenmiş ve kullanıcıya açıkça anlatılmış olmalıdır.

**Yapılmayacaklar (yayın öncesi):** WhatsApp'ın adı/logosu/arayüz taklidi, "WhatsApp'a bağlanma" iddiası (resmi API hariç), okunamayan içerik üzerinden "içerik taraması yapıyoruz" iddiası, denetlenmemiş "tamamen güvenli" mutlak ifadeler.

## 2. Sürüm kapsamı

### MVP (bu depo — teknik dikey dilim)

- Birebir metin sohbeti, şifreli görsel/dosya ekleri (web), çoklu cihaz (bağlantı koduyla; web + web), gerçek E2EE, web.
- E-posta + şifre, geliştirme amaçlı kişi dizini.
- Temel teslim/okundu, yeniden bağlanma, sayfa yenileme dayanıklılığı.

### Kapalı beta (önerilen)

- Web + iOS/Android geliştirici/TestFlight/Play internal kanalı.
- Telefon doğrulaması (e-posta doğrulaması ✅, şifre sıfırlama ✅, hesap silme ✅).
- Prekey yenileme, bildirimler (içeriksiz), çevrimdışı kuyruk.
- Çoklu cihazın ilk sürümü açıkça belirtilir: yeni cihaz bağlantı koduyla eklenir, geçmiş aktarılmaz; cihaz yönetimi web'dedir.
- Temel kullanıcı desteği ve güvenlik açığı bildirim kanalı.
- Bağımsız denetim başlatılmış; kapsam ve takvim net.

### Kamu yayını (V1.0) — önerilen minimum

- iOS + Android + web.
- Telefon doğrulaması (e-posta doğrulaması ✅; cihaz doğrulaması eklenmeli).
- **Çoklu cihaz bağlama:** ilk sürüm ✅ (bağlantı kodu, 5 cihaz, cihaz listesi/iptal web'de, canlı kopya senkronu). **Güvenlik numarası doğrulama ve kimlik değişimi uyarısı web'de ✅.** V1.0 için kalan: QR eşleştirme, geçmiş aktarımı, mobil onay/cihaz yönetimi, QR ile güvenlik numarası doğrulama ve doğrulamanın cihazlar arası senkronu.
- Birebir sohbet + gruplar (en fazla 3–10 kişiyle başlamak kabul edilebilir), medya (fotoğraf/dosya) ve içeriksiz push.
- Bağımsız denetim raporu; kritik/yüksek bulgular kapatılmış.
- KVKK/GDPR aydınlatma, gizlilik politikası, hesap silme, veri sahibi talepleri, olay müdahale planı.
- Mağaza onayları, destek kanalı, çökme/olay izleme.

**V1.0'a koymayın:** sesli/görüntülü arama, E2EE yedekleme/çoklu cihaz geçmiş transferi (çoklu cihaz bağlamayla karıştırılmamalı), bot/entegrasyon pazarı, kurumsal denetim arşivi, karmaşık medya düzenleme. Bunları V1.1+ olarak planlayın.

### V1.1+ fikirleri

- Sesli/görüntülü arama (WebRTC + TURN maliyeti; E2EE çağrı).
- Kullanıcı anahtarlı şifreli yedekleme / cihaz aktarımı.
- Masaüstü uygulaması (Electron/Tauri; web'e göre daha güçlü kod bütünlüğü).
- Kurumsal paket: yönetilen politikalar, denetim günlüğü (içerik değil), SSO, veri saklama politikaları.
- Tematik/erişilebilirlik özellikleri, çoklu dil.

## 3. Ürün ilkeleri ve UX

1. **Güveni görünür kılın.** "Uçtan uca şifreli" göstergesi, cihaz bilgisi, güvenlik numarası doğrulama ve kimlik değişimi uyarısı erişilebilir olmalı.
2. **Sınırları dürüstçe anlatın.** Metadata görülür; cihaz kaybında geçmiş kaybolur; web'de tarayıcı verileri temizlenirse kimlik yenilenir. Bunları aydınlatma metni ve uygulama içi yardımda yazın.
3. **Sade varsayılan.** "Kaybolan mesajlar", "okundu bilgisi kapatma", "son görülme" gibi ekler V1 sonrası; varsayılan olarak içerik dışı metadata'yı gereksiz toplamayın.
4. **Erişilebilirlik:** klavye kullanımı, ekran okuyucu etiketleri, yeterli kontrast (mevcut arayüz koyu tema; açık tema V1 sonrası), hareket azaltma tercihi.
5. **Yerelleştirme:** Türkçe ilk dil; İngilizce yayın öncesi eklenmeli. Metinler kod içinde dağınık değil, tek sözlükten gelmeli (henüz yok).

## 4. Mağaza yayın kontrol listesi

### Ortak

- [ ] Geliştirici hesapları (Apple Developer Program, Google Play Console) ve kuruluş doğrulaması.
- [ ] Gizlilik politikası, kullanım koşulları, destek sayfası/URL'si (herkese açık).
- [x] Uygulama içi hesap silme akışı (web + mobil; native cihaz testi bekliyor). Kalan: veri indirme, herkese açık silme sayfası, mağaza formlarında beyan.
- [x] Çoklu cihaz bağlama ve cihaz yönetimi (web; bağlantı kodu + cihaz listesi/kaldırma; native test bekliyor). Kalan: QR eşleştirme, geçmiş aktarımı, mobil onay/cihaz yönetimi, güvenlik numarası, kaldırılan cihazda uzaktan yerel silme.
- [x] Güvenlik numarası doğrulaması ve kimlik değişimi uyarısı (web; doğrulama cihaz başına; native test bekliyor). Kalan: QR kod tarama/görüntüleme, doğrulamanın cihazlar arası senkronu, mobil ekran, sohbet listesi rozetleri, daha katı doğrulanmamış kimliğe gönderim politikası.
- [x] Şifreli ekler (web; AES-256-GCM, görsel önizleme, dosya indirme, 16 MB, 30 gün). Kalan: mobilde gönderme/indirme arayüzü, büyük dosya/nesne deposu, thumbnail/EXIF temizliği, içerik taraması, kullanıcı kotası, mesaj/ek silme.
- [ ] Veri güvenliği / gizlilik etiketleri: toplanan veriler, amaçlar, üçüncü taraflar.
- [ ] Şifreleme kullanımı ve ihracat uyumluluğu beyanı.
- [ ] Yaş sınırı ve içerik derecelendirmesi.
- [ ] İçerik moderasyonu/şikâyet mekanizması ve kullanıcı engelleme.
- [ ] İmzalı sürümler, sürüm notları, ekran görüntüleri, tanıtım metni, uygulama ikonu.
- [ ] Çökme raporlama ve analitik: içerik yok; kullanıcı onayı ve aydınlatma ile.
- [ ] Şifreleme ve gizlilik iddialarının mağaza incelemesinde tutarlı olması.

### iOS

- [ ] App Store Connect kaydı, TestFlight iç/dış test.
- [ ] Push bildirim izin metni ve arka plan modları; arama yoksa VoIP push yok.
- [ ] Keychain erişim grupları, cihaz yedeğinden hariç tutma (gerekli özel anahtarlar).
- [ ] Ekran görüntüsü engelleme gibi seçenekler (opsiyonel).
- [ ] App Tracking Transparency gerektirmeyen, izleme yapmayan tasarım.

### Android

- [ ] Play Console, internal/closed testing kanalı, imzalı AAB.
- [ ] Data Safety formu; hassas izinler yok (rehber erişimi V1'de yoksa istemeyin).
- [ ] Android 13+ bildirim izni; uygun `POST_NOTIFICATIONS` akışı.
- [ ] Cihaz yedeği/auto backup kuralları: SQLCipher anahtarı ve özel anahtarlar dışarı çıkmasın.
- [ ] Play Integrity/cihaz bütünlüğü ileride değerlendirilebilir (kullanıcı gizliliğiyle dengeli).

## 5. Altyapı ve operasyon hazırlığı

- [ ] Alan adı, e-posta (SPF/DKIM/DMARC), TLS sertifikası, HSTS.
- [ ] Üretim Postgres, yedekleme, geri yükleme tatbikatı, disk şifreleme.
- [ ] Redis (WS pub/sub, rate limit, biletler), yatay ölçek, sağlık kontrolleri.
- [ ] WAF/DDoS, IP reputasyonu, kötüye kullanım alarmları; günlüklerde kişisel veri minimizasyonu.
- [ ] Sır yönetimi (secret manager/HSM), JWT imza anahtarı rotasyonu, erişim en az yetki.
- [ ] CI/CD: test, tip, bağımlılık taraması, imzalı derleme, sürüm geçmişi; geri alma.
- [ ] İzleme: uptime, WS bağlantı sayısı, mesaj gecikmesi, kuyruk, hata oranı, çözülemeyen zarf oranı (içerik yok), push teslim oranı.
- [ ] Destek araçları: içerik göremeyen hesap/oturum/cihaz görünümü; kullanıcı onaylı tanılama.
- [ ] Olay müdahalesi, nöbet planı (lansman sonrası), iletişim şablonları.

## 6. Hukuk ve uyum

Ayrıntılı liste [`02-guvenlik.md`](02-guvenlik.md) §6. Yayın öncesi:

- [ ] KVKK aydınlatma metni ve açık rıza gereken işlemler; veri envanteri.
- [ ] Gizlilik politikası, kullanım koşulları, çerez/yerel depolama açıklaması.
- [ ] Veri işleyen sözleşmeleri: SMS, e-posta, push, hosting, hata izleme.
- [ ] Yurt dışı aktarım değerlendirmesi; DPIA.
- [ ] Hesap silme, veri erişim/taşıma, ihlal bildirimi süreçleri.
- [ ] Çocuk güvenliği, yasa dışı içerik, yasal talep süreci; bölgesel yükümlülükler.
- [ ] Marka/alan adı/telif; üçüncü taraf lisans bildirimleri.

## 7. Gelir modeli seçenekleri (fikir)

- **Ücretsiz + premium:** temel 1:1/gruplar ücretsiz; daha büyük grup, daha fazla medya, çoklu cihaz/desktop, gelişmiş koruma ücretli. Reklam ve veri satışı E2EE vaadiyle çelişir; önerilmez.
- **Kurumsal:** ekip paketi, yönetim politikaları, SSO, denetim günlüğü (içerik değil), destek; E2EE mimarisiyle uyumlu.
- **Bağış/açık kaynak:** topluluk sürümü + destekli kurumsal sürüm; bağımsız denetim masrafını kullanıcılar finanse edebilir.

Gelir modeli, yayın öncesi KVKK aydınlatmasını ve mağaza beyanlarını etkiler; erkenden karar verin.

## 8. Lansman planı

1. **Teknik alfa (iç ekip):** web + mobil, 5–10 kullanıcı, temel akışlar, veri toplama yok.
2. **Kapalı beta (50–200 kişi):** TestFlight/Play internal + web; geri bildirim formu; çökme/performans; güvenlik açığı bildirim kanalı; haftalık sürüm.
3. **Denetim ve düzeltmeler:** bağımsız denetim; kritik/yüksek bulgular; yeniden test.
4. **Genişletilmiş beta (1.000–5.000):** kademeli davet, bölgesel yük testi, destek yükü, maliyet ölçümü (SMS, push, bant genişliği).
5. **Kamu yayını:** mağazalarda kademeli yayın; durum sayfası; güvenlik açığı politikası; ilk 30 gün yakın izleme.

**Geri alma kriterleri:** yüksek hata oranı, çözülemeyen zarf oranında artış, veri sızıntısı şüphesi, kritik güvenlik açığı, mağaza politikası ihlali.

## 9. Ölçüm ve geri bildirim

- Teknik: mesaj teslim gecikmesi (p50/p95), başarılı çözüm oranı, WS yeniden bağlanma sayısı, push→uyanma gecikmesi, çökme oranı, prekey stok seviyesi.
- Ürün: kayıt tamamlama, ilk sohbeti başlatma, davet dönüşümü, 7/30 gün elde tutma, destek talebi kategorileri.
- Gizlilik: içerik veya serbest metin loglanmaz; oturum kaydı/session replay kullanılmaz. Metrikler mümkünse cihazda toplanır, minimum ve toplu gönderilir; kullanıcıya açıklanır ve gerekliyse rıza alınır.

## 10. Yayın günü kontrolü (kısa liste)

- [ ] Yedekler alındı, geri yükleme test edildi; sırlar yönetimde.
- [ ] Sağlık kontrolleri, izleme, alarmlar, nöbetçi kişi/telefon belirlendi.
- [ ] Mağaza sürümleri onaylandı; web sürümü aynı commit'ten dağıtıldı.
- [ ] KVKK aydınlatma/gizlilik/kullanım koşulları yayında; destek kanalı açık.
- [ ] Güvenlik açığı bildirim adresi yayında; olay müdahale planı erişilebilir.
- [ ] Denetim bulguları kapatıldı; bilinen kalan riskler yönetimce kabul edildi.
- [ ] Geri alma planı ve iletişim şablonları hazır.
