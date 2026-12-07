# 2BS Fiyat API

Fiyat ve mağaza panelleri aynı Express API modülünü kullanır. Kaynak bu klasördedir; `Esitle-Fiyat-Arka-Uc.ps1` modülü Anket Backend içine eşitler. Üretimde mevcut Anket Render servisi `/fiyat-api/*` yolundan bu modülü sunar. Anket ekranları ve API yolları ayrı kalır; kullanıcı kimliği ortak Supabase Auth, `profiles` ve `user_roles` tablolarından gelir.

## Yerel çalıştırma

Kök klasörde `Start-Local.ps1` anket, yönetici ve fiyat servislerini sırasıyla 3001, 3002 ve 3003 portlarında açar. Fiyat girişi: `http://127.0.0.1:3003/login.html`. Tek servis için bu dizinde `npm ci`, ardından `npm start` kullanılabilir. `SUPABASE_URL`, `SUPABASE_ANON_KEY` ve `SUPABASE_SERVICE_ROLE_KEY` tanımlı olmalıdır. Son anahtar yalnız sunucuda kalmalıdır.

`npm test` canlı veritabanına yazmaz. Kök `Dogrula.ps1` komutu fiyat testlerini de çalıştırır.

## Veritabanı geçişi

Mevcut ortak Supabase projesinde `database/schema.sql` dosyasını çalıştırmayın; bu dosya sıfırdan kurulum şemasıdır. Fiyat incelemesi için 010, atomik fiyat kaydı için 016, mağaza başvurusu ve incelemesi için 017 geçişi gerekir. Aradaki 011–015 anket geçişleri kendi sırasıyla uygulanmalıdır. 018 anket yanıt/soru sürümünü, 019 ürün/bölge fiyat görünümleri ve atomik görev ödülünü, 020 barkod indeksini, 021 özel fiyat kanıtını, 022 geçici ürün başvurusu ve ayrı ürün fotoğrafını kurar. 021 ve 022 ortak projede salt okunur denetim ve geçici hesaplarla uçtan uca doğrulandı; test verisi temizlendi. Katalog ürünleri yönetici ekranından eklenir veya başvuru incelemesiyle açılır.

## Mevcut uçlar

- `POST /api/auth/login`, `POST /api/auth/register`, `POST /api/auth/fiyat-erisimini-ac`, `GET /api/auth/me`
- `GET /api/katalog/urunler`, `GET /api/katalog/urunler/:id`, `GET /api/katalog/kategoriler`, `GET /api/katalog/bolgeler`, `GET /api/katalog/magazalar`
- `POST/GET /api/urun-basvurulari`, `POST/GET /api/urun-basvurulari/:id/fotograf` (kullanıcı başvurusu ve özel ürün fotoğrafı)
- `POST /api/prices` (UUID `request_id`, fiyat, etkin mağaza, bölge ve katalog ürünü veya serbest ürün adı gerekir), `GET /api/prices`, `GET /api/prices/summary/today`
- `POST /api/prices/:id/kanit/:tur`, `GET /api/prices/:id/kanitlar` (incelemedeki fiyatın ürün önü / raf etiketi kanıtları)
- `GET /api/rewards`, `GET /api/rewards/summary`, `GET /api/tasks`, `POST /api/tasks/:id/claim`, `GET /api/bildirimler`
- `GET/PATCH /api/stores/me`, `GET /api/stores/me/products` (onaylı fiyat kayıtları)
- `GET/POST /api/stores/me/urunler`, `PATCH /api/stores/me/urunler/:id` (mağazaya ait ürün takibi)
- `GET/POST /api/stores/me/subeler`, `PATCH /api/stores/me/subeler/:id` ve mağaza analiz uçları
- `GET /api/stores/me/market` (Basic ve Premium), `GET /api/stores/me/competitor-analysis` ve `GET /api/stores/me/analizler` (Premium)

Fiyat web istemcisi doğrudan `:3003` adresinde `/api`, Anket ile aynı origin'deki `:3001/fiyat/` ve üretimde `/fiyat-api` yolunu kullanır. Vercel yönlendirmesi `2BS Anket Paneli/vercel.json` dosyasındadır ve mevcut `api.tobusinessservice.com` Render servisine gider. Ön yüzü yayımlamadan önce `Esitle-Fiyat-Paneli.ps1`, arka ucu yayımlamadan önce `Esitle-Fiyat-Arka-Uc.ps1` çalıştırılır.

Fiyat Backend ayrı yerel Git deposu geliştirme kaynağı olarak kalır; üretim için yeni GitHub deposu, Render servisi veya Porkbun alt alan adı gerekmez. Mevcut Anket Backend deposu Sharp bağımlılığı ve eşitlenen modülü içerir. Render sağlık denetimi `/health`, Fiyat modülü sağlık denetimi `/fiyat-api/health` adresindedir. Gerçek `.env` dosyaları ve `node_modules/` Git dışında tutulur.

Fiyat girişindeki “Şifremi unuttum” bağlantısı ortak Anket Paneli kurtarma sayfasına gider; yenileme bağlantısı anket kök yolundaki `reset-password.html` sayfasını açar. Bu dönüş adresinin Supabase Auth izinli yönlendirme adresleri arasında olması gerekir. Mağaza ürün detayları yalnızca mağazanın gerçek onaylı fiyat kayıtlarını gösterir.

Kalan ürün işleri ve yayın ölçütleri için kökteki `FIYAT-MAGAZA-GELISTIRME-PLANI.md` dosyasına bakın.
