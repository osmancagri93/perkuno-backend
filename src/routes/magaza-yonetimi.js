const router = require('express').Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { asenkronRota } = require('../middleware/asenkron-rota');

router.use(authenticate, requireRole('store_owner'));

async function etkinMagazayiBul(istek, yanit) {
  const { data, error } = await supabaseAdmin.from('stores')
    .select('id').eq('owner_user_id', istek.user.id).eq('status', 'active').maybeSingle();
  if (error) { yanit.status(503).json({ error: 'Mağaza bilgisi alınamadı.' }); return null; }
  if (!data) { yanit.status(404).json({ error: 'Etkin mağaza bulunamadı.' }); return null; }
  return data;
}

function metinGecerliMi(deger, uzunluk, zorunlu = false) {
  return (deger === undefined && !zorunlu) ||
    (typeof deger === 'string' && deger.trim().length >= (zorunlu ? 1 : 0) && deger.trim().length <= uzunluk);
}

function fiyatGecerliMi(deger) {
  return deger === null || (typeof deger === 'number' && Number.isFinite(deger) && deger > 0 && deger <= 99999999.99);
}

function pozitifId(deger) {
  const sayi = Number(deger);
  return Number.isSafeInteger(sayi) && sayi > 0 ? sayi : null;
}

router.patch('/me', asenkronRota(async (istek, yanit) => {
  const izinli = ['store_name', 'sektor', 'sehir', 'telefon', 'email'];
  if (!istek.body || Object.keys(istek.body).some(alan => !izinli.includes(alan)) ||
      !Object.keys(istek.body).length ||
      !metinGecerliMi(istek.body.store_name, 200) ||
      !metinGecerliMi(istek.body.sektor, 100) ||
      !metinGecerliMi(istek.body.sehir, 100) ||
      !metinGecerliMi(istek.body.telefon, 20) ||
      !metinGecerliMi(istek.body.email, 255) ||
      (istek.body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(istek.body.email))) {
    return yanit.status(422).json({ error: 'Mağaza bilgileri geçersiz.' });
  }
  const magaza = await etkinMagazayiBul(istek, yanit);
  if (!magaza) return;
  const degisiklikler = Object.fromEntries(Object.entries(istek.body).map(([alan, deger]) => [alan, deger.trim()]));
  if (degisiklikler.store_name === '') return yanit.status(422).json({ error: 'Mağaza adı boş olamaz.' });
  const { data, error } = await supabaseAdmin.from('stores').update(degisiklikler)
    .eq('id', magaza.id).eq('owner_user_id', istek.user.id).eq('status', 'active')
    .select('id,store_name,sektor,sehir,telefon,email').maybeSingle();
  if (error) return yanit.status(503).json({ error: 'Mağaza güncellenemedi.' });
  if (!data) return yanit.status(409).json({ error: 'Mağaza durumu değişti. Sayfayı yenileyin.' });
  yanit.json(data);
}));

router.get('/me/urunler', asenkronRota(async (istek, yanit) => {
  const magaza = await etkinMagazayiBul(istek, yanit);
  if (!magaza) return;
  const { data, error } = await supabaseAdmin.from('store_product_watchlist')
    .select('id,product_id,target_price,is_active,products(id,name,brand,unit_size,barcode)')
    .eq('store_id', magaza.id).order('id', { ascending: false }).limit(500);
  if (error) return yanit.status(503).json({ error: 'Ürünler alınamadı.' });
  yanit.json(data || []);
}));

router.post('/me/urunler', asenkronRota(async (istek, yanit) => {
  const urunId = pozitifId(istek.body?.product_id);
  const hedefFiyat = istek.body?.target_price ?? null;
  if (!urunId || !fiyatGecerliMi(hedefFiyat)) return yanit.status(422).json({ error: 'Ürün veya hedef fiyat geçersiz.' });
  const magaza = await etkinMagazayiBul(istek, yanit);
  if (!magaza) return;
  const { data: urun, error: urunHatasi } = await supabaseAdmin.from('products')
    .select('id').eq('id', urunId).maybeSingle();
  if (urunHatasi) return yanit.status(503).json({ error: 'Ürün doğrulanamadı.' });
  if (!urun) return yanit.status(404).json({ error: 'Ürün bulunamadı.' });
  const { data, error } = await supabaseAdmin.from('store_product_watchlist')
    .insert({ store_id: magaza.id, product_id: urunId, target_price: hedefFiyat, is_active: true })
    .select('id,product_id,target_price,is_active').single();
  if (error?.code === '23505') return yanit.status(409).json({ error: 'Ürün zaten mağazanıza ekli.' });
  if (error) return yanit.status(503).json({ error: 'Ürün eklenemedi.' });
  yanit.status(201).json(data);
}));

router.patch('/me/urunler/:id', asenkronRota(async (istek, yanit) => {
  const kayitId = pozitifId(istek.params.id);
  const alanlar = Object.keys(istek.body || {});
  if (!kayitId || !alanlar.length || alanlar.some(alan => !['target_price', 'is_active'].includes(alan)) ||
      (alanlar.includes('target_price') && !fiyatGecerliMi(istek.body.target_price)) ||
      (alanlar.includes('is_active') && typeof istek.body.is_active !== 'boolean')) {
    return yanit.status(422).json({ error: 'Ürün değişiklikleri geçersiz.' });
  }
  const magaza = await etkinMagazayiBul(istek, yanit);
  if (!magaza) return;
  const { data, error } = await supabaseAdmin.from('store_product_watchlist')
    .update(istek.body).eq('id', kayitId).eq('store_id', magaza.id)
    .select('id,product_id,target_price,is_active').maybeSingle();
  if (error) return yanit.status(503).json({ error: 'Ürün güncellenemedi.' });
  if (!data) return yanit.status(404).json({ error: 'Mağazanıza ait ürün bulunamadı.' });
  yanit.json(data);
}));

router.get('/me/subeler', asenkronRota(async (istek, yanit) => {
  const magaza = await etkinMagazayiBul(istek, yanit);
  if (!magaza) return;
  const { data, error } = await supabaseAdmin.from('store_branches')
    .select('id,sube_adi,sehir,ilce,region_id,adres').eq('store_id', magaza.id).order('id').limit(500);
  if (error) return yanit.status(503).json({ error: 'Şubeler alınamadı.' });
  yanit.json(data || []);
}));

async function subeBilgileriniDogrula(istek, yanit) {
  const { sube_adi: ad, region_id: bolgeId, adres } = istek.body || {};
  const id = pozitifId(bolgeId);
  if (!metinGecerliMi(ad, 200, true) || !id || !metinGecerliMi(adres, 1000)) {
    yanit.status(422).json({ error: 'Şube adı, bölge veya adres geçersiz.' }); return null;
  }
  const { data: bolge, error } = await supabaseAdmin.from('regions')
    .select('id,sehir,ilce').eq('id', id).maybeSingle();
  if (error) { yanit.status(503).json({ error: 'Bölge doğrulanamadı.' }); return null; }
  if (!bolge) { yanit.status(404).json({ error: 'Bölge bulunamadı.' }); return null; }
  return { sube_adi: ad.trim(), region_id: id, sehir: bolge.sehir, ilce: bolge.ilce,
    adres: typeof adres === 'string' ? adres.trim() : null };
}

router.post('/me/subeler', asenkronRota(async (istek, yanit) => {
  const magaza = await etkinMagazayiBul(istek, yanit);
  if (!magaza) return;
  const bilgiler = await subeBilgileriniDogrula(istek, yanit);
  if (!bilgiler) return;
  const { data, error } = await supabaseAdmin.from('store_branches')
    .insert({ store_id: magaza.id, ...bilgiler }).select('id,sube_adi,sehir,ilce,region_id,adres').single();
  if (error) return yanit.status(503).json({ error: 'Şube eklenemedi.' });
  yanit.status(201).json(data);
}));

router.patch('/me/subeler/:id', asenkronRota(async (istek, yanit) => {
  const kayitId = pozitifId(istek.params.id);
  if (!kayitId || Object.keys(istek.body || {}).some(alan => !['sube_adi', 'region_id', 'adres'].includes(alan))) {
    return yanit.status(422).json({ error: 'Şube değişiklikleri geçersiz.' });
  }
  const magaza = await etkinMagazayiBul(istek, yanit);
  if (!magaza) return;
  const bilgiler = await subeBilgileriniDogrula(istek, yanit);
  if (!bilgiler) return;
  const { data, error } = await supabaseAdmin.from('store_branches')
    .update(bilgiler).eq('id', kayitId).eq('store_id', magaza.id)
    .select('id,sube_adi,sehir,ilce,region_id,adres').maybeSingle();
  if (error) return yanit.status(503).json({ error: 'Şube güncellenemedi.' });
  if (!data) return yanit.status(404).json({ error: 'Mağazanıza ait şube bulunamadı.' });
  yanit.json(data);
}));

module.exports = router;
