const router = require('express').Router();
const { query, validationResult } = require('express-validator');
const { supabaseAdmin } = require('../config/supabase');
const { authenticate } = require('../middleware/auth');
const { asenkronRota } = require('../middleware/asenkron-rota');

router.use(authenticate);

function urunVeBolgeGecerliMi(req) {
  const urunId = Number(req.params.id);
  return Number.isSafeInteger(urunId) && urunId > 0
    && Number.isSafeInteger(req.query.region_id) && req.query.region_id > 0
    && validationResult(req).isEmpty();
}

function istanbulGunAraligi() {
  const bitis = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const baslangicTarihi = new Date(`${bitis}T00:00:00Z`);
  baslangicTarihi.setUTCDate(baslangicTarihi.getUTCDate() - 29);
  return { baslangic: baslangicTarihi.toISOString().slice(0, 10), bitis };
}

function gunlukFiyatlariHesapla(kayitlar) {
  // Sorgu en yeniden eskiye sıralıdır: aynı mağazanın aynı gündeki son gözlemi kullanılır.
  const tekil = new Set();
  const gunler = new Map();
  for (const kayit of kayitlar) {
    const fiyat = Number(kayit.fiyat);
    if (!kayit.entry_date || !kayit.store_id || !Number.isFinite(fiyat) || fiyat <= 0) continue;
    const anahtar = `${kayit.entry_date}:${kayit.store_id}`;
    if (tekil.has(anahtar)) continue;
    tekil.add(anahtar);
    const gun = gunler.get(kayit.entry_date) || { toplam: 0, magaza_sayisi: 0 };
    gun.toplam += fiyat;
    gun.magaza_sayisi++;
    gunler.set(kayit.entry_date, gun);
  }
  return [...gunler].sort(([ilk], [son]) => ilk.localeCompare(son))
    .map(([tarih, deger]) => ({
      tarih, ortalama_fiyat: Math.round(deger.toplam / deger.magaza_sayisi * 100) / 100,
      magaza_sayisi: deger.magaza_sayisi,
    }));
}

function katalogUrununuBicimlendir(urun) {
  const { image_verified_at: gorselDogrulama, ...alanlar } = urun;
  return { ...alanlar,
    image_url: gorselDogrulama ? urun.image_url : null,
    image_source_url: gorselDogrulama ? urun.image_source_url : null,
    image_rights: gorselDogrulama ? urun.image_rights : null,
    image_rights_note: gorselDogrulama ? urun.image_rights_note : null };
}

function referansFiyatiBicimlendir(kayit) {
  return {
    id: kayit.id,
    product_id: kayit.product_id,
    region_id: kayit.region_id,
    konum_kapsami: kayit.location_scope,
    magaza_adi: kayit.store_name,
    bolge_adi: kayit.bolge_adi,
    fiyat: kayit.price,
    para_birimi: kayit.currency,
    gozlem_tarihi: kayit.observed_on,
    gecerlilik_sonu: kayit.valid_until,
    kaynak_turu: kayit.source_type,
    kaynak_url: kayit.source_url,
    kaynak_notu: kayit.source_note,
    fiyat_turu: 'referans',
  };
}

async function referansFiyatlariniGetir(urunIdleri, kapsam, bolgeId, sinir, tarihiDahil = false) {
  const bugun = istanbulGunAraligi().bitis;
  const ilkGun = new Date(`${bugun}T00:00:00Z`);
  ilkGun.setUTCDate(ilkGun.getUTCDate() - 30);
  const gorulen = new Set();
  const guncel = [];
  const sayfaBoyutu = 500;
  // Kaynak türüne göre azami gösterim 30 gündür. Önce en yeni aktif gözlemi
  // seçip ardından süreyi kontrol etmek eski fiyatın yeniden görünmesini önler.
  for (let baslangic = 0; baslangic <= 10000; baslangic += sayfaBoyutu) {
    let sorgu = supabaseAdmin.from('retailer_reference_prices')
      .select('id,product_id,store_id,region_id,location_scope,price,currency,observed_on,valid_until,source_type,source_url,source_note,created_at,stores(store_name,status),regions(bolge_adi)')
      .eq('is_active', true).eq('location_scope', kapsam).in('product_id', urunIdleri);
    if (!tarihiDahil) sorgu = sorgu.gte('observed_on', ilkGun.toISOString().slice(0, 10));
    sorgu = sorgu.lte('observed_on', bugun)
      .order('observed_on', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(baslangic, baslangic + sayfaBoyutu - 1);
    sorgu = kapsam === 'region' ? sorgu.eq('region_id', bolgeId) : sorgu.is('region_id', null);
    const { data, error } = await sorgu;
    if (error) return { data: [], error };
    for (const kayit of data || []) {
      if (kayit.stores?.status !== 'active') continue;
      const anahtar = `${kayit.product_id}:${kayit.store_id}:${kayit.region_id ?? 0}`;
      if (gorulen.has(anahtar)) continue;
      gorulen.add(anahtar);
      if (tarihiDahil || kayit.valid_until >= bugun) guncel.push({
        ...kayit, store_name: kayit.stores.store_name,
        bolge_adi: kayit.regions?.bolge_adi || null,
      });
    }
    if ((data || []).length < sayfaBoyutu) {
      guncel.sort((ilk, son) => Number(ilk.price) - Number(son.price));
      return { data: sinir == null ? guncel : guncel.slice(0, sinir), error: null };
    }
  }
  return { data: [], error: new Error('Kaynaklı fiyat geçmişi sorgu sınırını aştı.') };
}

const fiyatKapsamiCache = new Map();

// Katalog sayfalamasından önce fiyatlı ürünleri belirler. Bu tarama her fiyat
// kaynağının en son etkin gözlemini kullanır; süresi biten fiyatın yerine daha
// eski, uzun süreli bir fiyatın geri gelmesini önler.
async function fiyatKapsaminiGetir(tarihiDahil = false) {
  const { baslangic: onayliBaslangic, bitis: bugun } = istanbulGunAraligi();
  const cacheKey = `${bugun}:${tarihiDahil}`;
  const cache = fiyatKapsamiCache.get(cacheKey);
  if (process.env.NODE_ENV === 'production' && cache?.expires > Date.now()) return cache.value;
  const ilkGun = new Date(`${bugun}T00:00:00Z`);
  ilkGun.setUTCDate(ilkGun.getUTCDate() - 30);
  const baslangic = ilkGun.toISOString().slice(0, 10);
  const sayfaBoyutu = 500;
  const enCokSatir = 10000;
  const referanslar = [];
  const onaylilar = [];
  for (let bas = 0; bas <= enCokSatir; bas += sayfaBoyutu) {
    if (bas === enCokSatir) throw new Error('Kaynaklı fiyat kapsamı tarama sınırını aştı.');
    let sorgu = supabaseAdmin.from('retailer_reference_prices')
      .select('id,product_id,store_id,region_id,location_scope,price,currency,observed_on,valid_until,source_type,source_url,source_note,created_at,stores(store_name,status),regions(bolge_adi)')
      .eq('is_active', true);
    if (!tarihiDahil) sorgu = sorgu.gte('observed_on', baslangic);
    sorgu = sorgu.lte('observed_on', bugun)
      .order('observed_on', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
    const { data, error } = await sorgu.range(bas, bas + sayfaBoyutu - 1);
    if (error) throw error;
    referanslar.push(...(data || []));
    if ((data || []).length < sayfaBoyutu) break;
  }
  for (let bas = 0; bas <= enCokSatir; bas += sayfaBoyutu) {
    if (bas === enCokSatir) throw new Error('Onaylı fiyat kapsamı tarama sınırını aştı.');
    const { data, error } = await supabaseAdmin.from('urun_bolge_guncel_fiyatlari_v1')
      .select('product_id,region_id,fiyat,entry_date,store_name,bolge_adi')
      .gte('entry_date', onayliBaslangic).lte('entry_date', bugun)
      .order('entry_date', { ascending: false })
      .order('product_id').order('region_id')
      .range(bas, bas + sayfaBoyutu - 1);
    if (error) throw error;
    onaylilar.push(...(data || []));
    if ((data || []).length < sayfaBoyutu) break;
  }
  const gorulen = new Set();
  const guncelReferanslar = [];
  const tarihiReferanslar = [];
  for (const satir of referanslar) {
    if (satir.stores?.status !== 'active') continue;
    const anahtar = `${satir.product_id}:${satir.store_id}:${satir.region_id ?? 0}:${satir.location_scope}`;
    if (gorulen.has(anahtar)) continue;
    gorulen.add(anahtar);
    const fiyat = { ...satir, store_name: satir.stores.store_name,
      bolge_adi: satir.regions?.bolge_adi || null };
    if (satir.valid_until >= bugun) guncelReferanslar.push(fiyat);
    else if (tarihiDahil) tarihiReferanslar.push(fiyat);
  }
  const value = { referanslar: guncelReferanslar, tarihiReferanslar, onaylilar };
  if (process.env.NODE_ENV === 'production') {
    fiyatKapsamiCache.set(cacheKey, { value, expires: Date.now() + 30000 });
  }
  return value;
}

function katalogFiyatliUrunleri(kapsam, bolgeId, tarihiDahil = false) {
  const idler = new Set();
  const ornekler = new Map();
  const tarihiFiyatlar = new Map();
  for (const fiyat of kapsam.onaylilar) {
    if (bolgeId && fiyat.region_id !== bolgeId) continue;
    idler.add(fiyat.product_id);
    if (!bolgeId && !ornekler.has(fiyat.product_id)) ornekler.set(fiyat.product_id, {
      fiyat_turu: 'onayli', fiyat: fiyat.fiyat, store_name: fiyat.store_name,
      region_id: fiyat.region_id, bolge_adi: fiyat.bolge_adi,
      entry_date: fiyat.entry_date,
    });
  }
  for (const fiyat of kapsam.referanslar) {
    if (bolgeId && !(fiyat.location_scope === 'unlocated_web' ||
        (fiyat.location_scope === 'region' && fiyat.region_id === bolgeId))) continue;
    idler.add(fiyat.product_id);
    if (!bolgeId && fiyat.location_scope === 'region' && !ornekler.has(fiyat.product_id)) {
      ornekler.set(fiyat.product_id, referansFiyatiBicimlendir(fiyat));
    }
  }
  if (tarihiDahil) for (const fiyat of kapsam.tarihiReferanslar) {
    if (bolgeId && !(fiyat.location_scope === 'unlocated_web' ||
        (fiyat.location_scope === 'region' && fiyat.region_id === bolgeId))) continue;
    idler.add(fiyat.product_id);
    const onceki = tarihiFiyatlar.get(fiyat.product_id);
    if (!onceki || (bolgeId && onceki.konum_kapsami === 'unlocated_web' &&
        fiyat.location_scope === 'region')) {
      tarihiFiyatlar.set(fiyat.product_id, {
        ...referansFiyatiBicimlendir(fiyat), guncel_mi: false,
      });
    }
  }
  return { idler: [...idler], ornekler, tarihiFiyatlar };
}

router.get('/kategoriler', asenkronRota(async (_req, res) => {
  const { data, error } = await supabaseAdmin.from('product_categories')
    .select('id,name,parent_id').order('name').limit(500);
  if (error) return res.status(503).json({ error: 'Ürün kategorileri alınamadı.' });
  res.json(data || []);
}));

router.get('/urunler', [
  query('q').optional().isString().isLength({ max: 100 }),
  query('barcode').optional().isString().matches(/^[0-9]{8,14}$/),
  query('page').optional().isInt({ min: 1, max: 10000 }).toInt(),
  query('category_id').optional().isInt({ min: 1 }).toInt(),
  query('region_id').optional().isInt({ min: 1 }).toInt(),
  query('include_unpriced').optional().equals('1'),
  query('include_historical').optional().equals('1'),
], asenkronRota(async (req, res) => {
  const hatalar = validationResult(req);
  if (!hatalar.isEmpty()) {
    const barkodGecersiz = hatalar.array().some(hata => hata.path === 'barcode');
    return res.status(422).json({ error: barkodGecersiz
      ? 'Barkod 8 ile 14 rakamdan oluşmalı.' : 'Geçersiz arama.' });
  }
  if (req.query.barcode !== undefined && req.query.q !== undefined) {
    return res.status(422).json({ error: 'Barkod ve metin araması aynı istekte kullanılamaz.' });
  }
  if (req.query.include_unpriced !== undefined && req.query.barcode === undefined &&
      !String(req.query.q || '').trim()) {
    return res.status(422).json({ error: 'Fiyatsız ürün araması için barkod veya ürün adı gerekli.' });
  }
  const page = req.query.page || 1;
  const limit = 50;
  const fiyatsizDahil = req.query.include_unpriced === '1';
  const tarihiDahil = req.query.include_historical === '1';
  let kapsam = { idler: [], ornekler: new Map(), tarihiFiyatlar: new Map() };
  if (!fiyatsizDahil) {
    try { kapsam = katalogFiyatliUrunleri(await fiyatKapsaminiGetir(tarihiDahil), req.query.region_id, tarihiDahil); }
    catch { return res.status(503).json({ error: 'Güncel fiyat kapsamı alınamadı.' }); }
    if (!kapsam.idler.length) return res.json({ data: [], total: 0, page, limit });
    if (kapsam.idler.length > 1500) return res.status(503).json({ error: 'Katalog kapsamı sorgu sınırını aştı.' });
  }
  let sorgu = supabaseAdmin.from('products')
    .select('id,name,brand,barcode,unit_size,category_id,image_url,image_source_url,image_rights,image_rights_note,image_verified_at,product_categories(name)', { count: 'exact' })
    .eq('is_published', true).order('name').range((page - 1) * limit, page * limit - 1);
  if (!fiyatsizDahil) sorgu = sorgu.in('id', kapsam.idler);
  const arama = String(req.query.q || '').trim();
  if (req.query.barcode) sorgu = sorgu.eq('barcode', req.query.barcode);
  else if (arama) sorgu = sorgu.ilike('name', `%${arama.replace(/[%_]/g, '\\$&')}%`);
  if (req.query.category_id) sorgu = sorgu.eq('category_id', req.query.category_id);
  const { data, count, error } = await sorgu;
  if (error) return res.status(503).json({ error: 'Ürün kataloğu alınamadı.' });
  let fiyatlar = [];
  if (req.query.region_id && data?.length) {
    const { baslangic, bitis } = istanbulGunAraligi();
    const sonuc = await supabaseAdmin.from('urun_bolge_guncel_fiyatlari_v1')
      .select('product_id,region_id,fiyat,entry_date,store_name,bolge_adi')
      .eq('region_id', req.query.region_id).in('product_id', data.map(urun => urun.id))
      .gte('entry_date', baslangic).lte('entry_date', bitis);
    if (sonuc.error) return res.status(503).json({ error: 'Bölgesel fiyatlar alınamadı. Veritabanı geçişi 019 gerekli olabilir.' });
    fiyatlar = sonuc.data || [];
  }
  let referansFiyatlar = [];
  let konumsuzReferansFiyatlar = [];
  if (data?.length) {
    const urunIdleri = data.map(urun => urun.id);
    const [bolgesel, konumsuz] = await Promise.all([
      req.query.region_id
        ? referansFiyatlariniGetir(urunIdleri, 'region', req.query.region_id, null)
        : Promise.resolve({ data: [], error: null }),
      referansFiyatlariniGetir(urunIdleri, 'unlocated_web', null, null),
    ]);
    if (bolgesel.error || konumsuz.error) return res.status(503).json({ error: 'Kaynaklı mağaza fiyatları alınamadı. Veritabanı geçişi 023 gerekli olabilir.' });
    referansFiyatlar = bolgesel.data || [];
    konumsuzReferansFiyatlar = konumsuz.data || [];
  }
  const fiyatHaritasi = new Map(fiyatlar.map(fiyat => [fiyat.product_id, fiyat]));
  const referansHaritasi = new Map();
  for (const fiyat of referansFiyatlar) {
    if (!referansHaritasi.has(fiyat.product_id)) {
      referansHaritasi.set(fiyat.product_id, referansFiyatiBicimlendir(fiyat));
    }
  }
  const konumsuzReferansHaritasi = new Map();
  for (const fiyat of konumsuzReferansFiyatlar) {
    if (!konumsuzReferansHaritasi.has(fiyat.product_id)) {
      konumsuzReferansHaritasi.set(fiyat.product_id, referansFiyatiBicimlendir(fiyat));
    }
  }
  res.json({ data: (data || []).map(urun => ({ ...katalogUrununuBicimlendir(urun),
    guncel_fiyat: fiyatHaritasi.get(urun.id) || null,
    referans_fiyat: referansHaritasi.get(urun.id) || null,
    konumsuz_referans_fiyat: konumsuzReferansHaritasi.get(urun.id) || null,
    ornek_fiyat: req.query.region_id ? null : kapsam.ornekler.get(urun.id) || null,
    son_gozlem_fiyati: tarihiDahil ? kapsam.tarihiFiyatlar.get(urun.id) || null : null })),
  total: count || 0, page, limit });
}));

router.get('/urunler/:id/gecmis', [
  query('region_id').isInt({ min: 1 }).toInt(),
], asenkronRota(async (req, res) => {
  if (!urunVeBolgeGecerliMi(req)) return res.status(422).json({ error: 'Ürün veya bölge geçersiz.' });
  const { baslangic, bitis } = istanbulGunAraligi();
  const { data, count, error } = await supabaseAdmin.from('price_entries')
    .select('id,store_id,entry_date,created_at,fiyat', { count: 'exact' })
    .eq('product_id', Number(req.params.id))
    .eq('region_id', req.query.region_id)
    .eq('status', 'approved')
    .eq('para_birimi', 'TRY')
    .gte('entry_date', baslangic).lte('entry_date', bitis)
    .order('entry_date', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: false }).limit(1001);
  if (error) return res.status(503).json({ error: 'Fiyat geçmişi alınamadı.' });
  const sinirAsildi = count == null ? (data || []).length >= 1000
    : Number(count) > 1000 || (data || []).length > 1000;
  res.json({ baslangic, bitis, sinir_asildi: sinirAsildi,
    gunler: sinirAsildi ? [] : gunlukFiyatlariHesapla(data || []) });
}));

router.get('/urunler/:id/magazalar', [
  query('region_id').isInt({ min: 1 }).toInt(),
], asenkronRota(async (req, res) => {
  if (!urunVeBolgeGecerliMi(req)) return res.status(422).json({ error: 'Ürün veya bölge geçersiz.' });
  const { baslangic, bitis } = istanbulGunAraligi();
  const { data, error } = await supabaseAdmin.from('magaza_urun_son_fiyatlari_v1')
    .select('store_name,bolge_adi,fiyat,entry_date')
    .eq('product_id', Number(req.params.id))
    .eq('region_id', req.query.region_id)
    .gte('entry_date', baslangic).lte('entry_date', bitis)
    .order('fiyat', { ascending: true }).limit(51);
  if (error) return res.status(503).json({ error: 'Mağaza fiyatları alınamadı. Veritabanı geçişi 019 gerekli olabilir.' });
  res.json({ data: (data || []).slice(0, 50).map(kayit => ({
    store_name: kayit.store_name, bolge_adi: kayit.bolge_adi,
    fiyat: kayit.fiyat, entry_date: kayit.entry_date,
  })), daha_fazla: (data || []).length > 50 });
}));

router.get('/urunler/:id', [
  query('region_id').optional().isInt({ min: 1 }).toInt(),
], asenkronRota(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1 || !validationResult(req).isEmpty()) {
    return res.status(422).json({ error: 'Ürün veya bölge geçersiz.' });
  }
  const { data: urun, error: urunHatasi } = await supabaseAdmin.from('products')
    .select('id,name,brand,barcode,unit_size,category_id,image_url,image_source_url,image_rights,image_rights_note,image_verified_at,product_categories(name)')
    .eq('id', id).eq('is_published', true).maybeSingle();
  if (urunHatasi) return res.status(503).json({ error: 'Ürün alınamadı.' });
  if (!urun) return res.status(404).json({ error: 'Ürün bulunamadı.' });
  const { baslangic, bitis } = istanbulGunAraligi();
  let sorgu = supabaseAdmin.from('urun_bolge_guncel_fiyatlari_v1')
    .select('region_id,fiyat,entry_date,store_name,bolge_adi,sehir,ilce')
    .eq('product_id', id)
    .gte('entry_date', baslangic).lte('entry_date', bitis)
    .order('entry_date', { ascending: false }).limit(100);
  if (req.query.region_id) sorgu = sorgu.eq('region_id', req.query.region_id);
  const { data: fiyatlar, error: fiyatHatasi } = await sorgu;
  if (fiyatHatasi) return res.status(503).json({ error: 'Bölgesel fiyatlar alınamadı. Veritabanı geçişi 019 gerekli olabilir.' });
  const [bolgesel, konumsuz] = await Promise.all([
    req.query.region_id
      ? referansFiyatlariniGetir([id], 'region', req.query.region_id, 100, true)
      : Promise.resolve({ data: [], error: null }),
    referansFiyatlariniGetir([id], 'unlocated_web', null, 100, true),
  ]);
  if (bolgesel.error || konumsuz.error) return res.status(503).json({ error: 'Kaynaklı mağaza fiyatları alınamadı. Veritabanı geçişi 023 gerekli olabilir.' });
  const bugun = istanbulGunAraligi().bitis;
  res.json({ ...katalogUrununuBicimlendir(urun), fiyatlar: fiyatlar || [],
    referans_fiyatlar: (bolgesel.data || []).filter(fiyat => fiyat.valid_until >= bugun).map(referansFiyatiBicimlendir),
    konumsuz_referans_fiyatlar: (konumsuz.data || []).filter(fiyat => fiyat.valid_until >= bugun).map(referansFiyatiBicimlendir),
    tarihi_referans_fiyatlar: [...(bolgesel.data || []), ...(konumsuz.data || [])]
      .filter(fiyat => fiyat.valid_until < bugun)
      .sort((ilk, son) => son.observed_on.localeCompare(ilk.observed_on))
      .map(fiyat => ({ ...referansFiyatiBicimlendir(fiyat), guncel_mi: false })) });
}));

router.get('/bolgeler', asenkronRota(async (_req, res) => {
  const { data, error } = await supabaseAdmin.from('regions')
    .select('id,sehir,ilce,bolge_adi').order('sehir').order('ilce').limit(1000);
  if (error) return res.status(503).json({ error: 'Bölge listesi alınamadı.' });
  res.json(data || []);
}));

router.get('/magazalar', asenkronRota(async (_req, res) => {
  const { data, error } = await supabaseAdmin.from('stores')
    .select('id,store_name,sehir').eq('status', 'active').order('store_name').limit(500);
  if (error) return res.status(503).json({ error: 'Mağaza listesi alınamadı.' });
  res.json(data || []);
}));

module.exports = router;
module.exports.gunlukFiyatlariHesapla = gunlukFiyatlariHesapla;
