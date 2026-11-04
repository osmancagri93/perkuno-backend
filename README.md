# 2BS Fiyat API

Fiyat ve mağaza panelleri aynı Express API'sini kullanır. Anket API'si ayrı servistir; kullanıcı kimliği ortak Supabase Auth, `profiles` ve `user_roles` tablolarından gelir.

## Yerel çalıştırma

Kök klasörde `Start-Local.ps1` anket, yönetici ve fiyat servislerini sırasıyla 3001, 3002 ve 3003 portlarında açar. Fiyat girişi: `http://127.0.0.1:3003/login.html`. Tek servis için bu dizinde `npm ci`, ardından `npm start` kullanılabilir. `SUPABASE_URL`, `SUPABASE_ANON_KEY` ve `SUPABASE_SERVICE_ROLE_KEY` tanımlı olmalıdır. Son anahtar yalnız sunucuda kalmalıdır.

`npm test` canlı veritabanına yazmaz. Kök `Dogrula.ps1` komutu fiyat testlerini de çalıştırır.

## Veritabanı geçişi

Mevcut ortak Supabase projesinde `database/schema.sql` dosyasını çalıştırmayın; bu dosya sıfırdan kurulum şemasıdır. Fiyat incelemesi için 010, atomik fiyat kaydı için 016, mağaza başvurusu ve incelemesi için 017 geçişi gerekir. Aradaki 011–015 anket geçişleri kendi sırasıyla uygulanmalıdır. 018 anket yanıt/soru sürümünü, 019 ise ürün/bölge fiyat görünümleri ve atomik görev ödülünü kurar. 018 ve 019 ortak projede uygulandı; `node shared/fiyat-yeni-gecis-denetimi.js` ve geçici hesaplarla `node shared/fiyat-uctan-uca-dogrulama.js --calistir` başarılı oldu. Katalog ürünleri yönetici ekranından eklenir.

## Mevcut uçlar

- `POST /api/auth/login`, `POST /api/auth/register`, `POST /api/auth/fiyat-erisimini-ac`, `GET /api/auth/me`
- `GET /api/katalog/urunler`, `GET /api/katalog/urunler/:id`, `GET /api/katalog/kategoriler`, `GET /api/katalog/bolgeler`, `GET /api/katalog/magazalar`
- `POST /api/prices` (UUID `request_id`, fiyat, etkin mağaza, bölge ve katalog ürünü veya serbest ürün adı gerekir), `GET /api/prices`, `GET /api/prices/summary/today`
- `GET /api/rewards`, `GET /api/rewards/summary`, `GET /api/tasks`, `POST /api/tasks/:id/claim`, `GET /api/bildirimler`
- `GET/PATCH /api/stores/me`, `GET /api/stores/me/products` (onaylı fiyat kayıtları)
- `GET/POST /api/stores/me/urunler`, `PATCH /api/stores/me/urunler/:id` (mağazaya ait ürün takibi)
- `GET/POST /api/stores/me/subeler`, `PATCH /api/stores/me/subeler/:id` ve mağaza analiz uçları
- `GET /api/stores/me/market` (Basic ve Premium), `GET /api/stores/me/competitor-analysis` ve `GET /api/stores/me/analizler` (Premium)

Fiyat web istemcisi doğrudan `:3003` adresinde `/api`, Anket ile aynı origin'deki `:3001/fiyat/` ve üretimde `/fiyat-api` yolunu kullanır. Vercel yönlendirmesi `2BS Anket Paneli/vercel.json` dosyasındadır. Render'da Fiyat API için `fiyat-api.tobusinessservice.com` özel alan adı ve üretimde `ALLOWED_ORIGINS=https://tobusinessservice.com` gerekir. Ön yüzü Vercel projesine almadan önce kökte `Esitle-Fiyat-Paneli.ps1` çalıştırın.

Fiyat Backend için ayrı yerel Git deposu hazırlandı; uzak GitHub adresi henüz bağlı değildir. Render'a bağlanacak depoya `package.json`, `package-lock.json`, `src/`, `render.yaml` ve testler gönderilir. `.gitignore`, gerçek `.env` dosyasını ve `node_modules/` klasörünü dışarıda tutar. `render.yaml` içindeki üç Supabase değişkeni Render kurulumunda gizli değer olarak girilir; özel alan adı Render panelinden eklenir ve Porkbun DNS kaydı Render'ın verdiği hedefe yönlendirilir. Render sağlık adresi `/health` olmalıdır.

Fiyat girişindeki “Şifremi unuttum” bağlantısı ortak Anket Paneli kurtarma sayfasına gider; yenileme bağlantısı anket kök yolundaki `reset-password.html` sayfasını açar. Bu dönüş adresinin Supabase Auth izinli yönlendirme adresleri arasında olması gerekir. Mağaza ürün detayları yalnızca mağazanın gerçek onaylı fiyat kayıtlarını gösterir.

Kalan ürün işleri ve yayın ölçütleri için kökteki `FIYAT-MAGAZA-GELISTIRME-PLANI.md` dosyasına bakın.
