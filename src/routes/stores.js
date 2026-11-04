// Mağaza paneli route'ları
const router = require('express').Router();
const { query, validationResult } = require('express-validator');
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { asenkronRota } = require('../middleware/asenkron-rota');

// ── Mağaza profili getir ──────────────────────────────────────
router.get('/me', authenticate, requireRole('store_owner', 'admin'), asenkronRota(async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from('stores')
    .select(`
      *,
      subscription_plans (name, monthly_price, features_json),
      store_subscriptions (status, renews_at)
    `)
    .eq('owner_user_id', req.user.id)
    .single();

  if (error || !data) return res.status(404).json({ error: 'Mağaza bulunamadı.' });
  res.json(data);
}));

// ── Mağaza ürün fiyat özeti (mağazanın kendi ürünleri) ───────
router.get('/me/products',
  authenticate,
  requireRole('store_owner', 'admin'),
  [
    query('product_id').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 500 }).toInt(),
    query('status').optional().isIn(['approved', 'pending', 'rejected', 'needs_review', '']),
  ],
  asenkronRota(async (req, res) => {
    if (!validationResult(req).isEmpty()) return res.status(422).json({ error: 'Geçersiz filtre.' });
    const { data: store } = await supabaseAdmin
      .from('stores')
      .select('id, subscription_plan_id')
      .eq('owner_user_id', req.user.id)
      .eq('status', 'active')
      .single();

    if (!store) return res.status(404).json({ error: 'Mağaza bulunamadı.' });

    let queryBuilder = supabaseAdmin
      .from('price_entries')
      .select(`
        id, fiyat, entry_date, status, product_id,
        products (id, name, brand, unit_size, product_categories(name)),
        regions (bolge_adi)
      `, { count: 'exact' })
      .eq('store_id', store.id)
      .order('entry_date', { ascending: false });

    // Opsiyonel filtreler
    if (req.query.product_id) queryBuilder = queryBuilder.eq('product_id', req.query.product_id);
    if (req.query.status)     queryBuilder = queryBuilder.eq('status', req.query.status);
    else                      queryBuilder = queryBuilder.eq('status', 'approved');
    const limit = req.query.limit || 200;
    queryBuilder = queryBuilder.limit(limit);

    const { data, error, count } = await queryBuilder;
    if (error) return res.status(500).json({ error: 'Ürünler alınamadı.' });
    res.json({ data: data || [], total: count || 0 });
  })
);

// ── Piyasa fiyat özeti (Basic ve Premium) ─────────────────────
router.get('/me/market',
  authenticate,
  requireRole('store_owner', 'admin'),
  [query('region_id').optional().isInt({ min: 1 }).toInt(),
    query('product_id').optional().isInt({ min: 1 }).toInt()],
  asenkronRota(async (req, res) => {
    if (!validationResult(req).isEmpty()) return res.status(422).json({ error: 'Piyasa filtresi geçersiz.' });
    const { data: store, error: magazaHatasi } = await supabaseAdmin
      .from('stores')
      .select('id, subscription_plans(features_json)')
      .eq('owner_user_id', req.user.id)
      .eq('status', 'active')
      .maybeSingle();

    if (magazaHatasi) return res.status(503).json({ error: 'Mağaza bilgisi alınamadı.' });
    if (!store) return res.status(404).json({ error: 'Etkin mağaza bulunamadı.' });
    const features = store?.subscription_plans?.features_json || {};
    if (!features.price_view && !features.market_overview) {
      return res.status(403).json({ error: 'Piyasa fiyatı görüntüleme yetkisi bulunamadı.' });
    }
    let sorgu = supabaseAdmin.from('piyasa_ozeti_v1')
      .select('product_id,region_id,bolge_adi,sehir,ilce,magaza_sayisi,ortalama_fiyat,en_dusuk_fiyat,en_yuksek_fiyat,son_tarih')
      .order('son_tarih', { ascending: false }).limit(100);
    if (req.query.region_id) sorgu = sorgu.eq('region_id', req.query.region_id);
    if (req.query.product_id) sorgu = sorgu.eq('product_id', req.query.product_id);
    const { data, error } = await sorgu;
    if (error) return res.status(503).json({ error: 'Piyasa verileri alınamadı. Veritabanı geçişi 019 gerekli olabilir.' });
    const urunKimlikleri = [...new Set((data || []).map(kayit => kayit.product_id))];
    let urunler = [];
    if (urunKimlikleri.length) {
      const sonuc = await supabaseAdmin.from('products')
        .select('id,name,brand,product_categories(name)').in('id', urunKimlikleri);
      if (sonuc.error) return res.status(503).json({ error: 'Piyasa ürünleri alınamadı.' });
      urunler = sonuc.data || [];
    }
    const urunHaritasi = new Map(urunler.map(urun => [urun.id, urun]));
    res.json((data || []).map(kayit => ({ ...kayit, urun: urunHaritasi.get(kayit.product_id) || null })));
  })
);

// ── Rakip analizi (Premium özellik) ──────────────────────────
router.get('/me/competitor-analysis',
  authenticate,
  requireRole('store_owner', 'admin'),
  [query('product_id').isInt({ min: 1 }).toInt(),
    query('region_id').isInt({ min: 1 }).toInt()],
  asenkronRota(async (req, res) => {
    if (!validationResult(req).isEmpty()) return res.status(422).json({ error: 'Ürün ve bölge seçiniz.' });
    const { data: store, error: magazaHatasi } = await supabaseAdmin
      .from('stores')
      .select('id, subscription_plans(features_json)')
      .eq('owner_user_id', req.user.id)
      .eq('status', 'active')
      .maybeSingle();

    if (magazaHatasi) return res.status(503).json({ error: 'Mağaza bilgisi alınamadı.' });
    if (!store) return res.status(404).json({ error: 'Etkin mağaza bulunamadı.' });
    const features = store?.subscription_plans?.features_json || {};
    if (!features.competitor_analysis) {
      return res.status(403).json({ error: 'Bu özellik Premium üyelik gerektirir.', upgrade_required: true });
    }

    const [fiyatSonucu, urunSonucu] = await Promise.all([
      supabaseAdmin.from('magaza_urun_son_fiyatlari_v1')
        .select('store_id,store_name,fiyat,entry_date')
        .eq('product_id', req.query.product_id).eq('region_id', req.query.region_id)
        .order('fiyat').limit(100),
      supabaseAdmin.from('products').select('id,name').eq('id', req.query.product_id).maybeSingle(),
    ]);
    if (fiyatSonucu.error || urunSonucu.error) {
      return res.status(503).json({ error: 'Rakip fiyatları alınamadı. Veritabanı geçişi 019 gerekli olabilir.' });
    }
    if (!urunSonucu.data) return res.status(404).json({ error: 'Ürün bulunamadı.' });
    const fiyatlar = fiyatSonucu.data || [];
    const kendiFiyati = fiyatlar.find(kayit => kayit.store_id === store.id);
    res.json(fiyatlar.map(kayit => ({
      store_name: kayit.store_name,
      product_name: urunSonucu.data.name,
      price: Number(kayit.fiyat),
      price_diff: kendiFiyati ? Number((Number(kayit.fiyat) - Number(kendiFiyati.fiyat)).toFixed(2)) : null,
      is_self: kayit.store_id === store.id,
      entry_date: kayit.entry_date,
    })));
  })
);

router.get('/me/analizler', authenticate, requireRole('store_owner', 'admin'),
  asenkronRota(async (istek, yanit) => {
    const { data: magaza, error: magazaHatasi } = await supabaseAdmin.from('stores')
      .select('id,subscription_plans(features_json)').eq('owner_user_id', istek.user.id)
      .eq('status', 'active').maybeSingle();
    if (magazaHatasi) return yanit.status(503).json({ error: 'Mağaza bilgisi alınamadı.' });
    if (!magaza) return yanit.status(404).json({ error: 'Etkin mağaza bulunamadı.' });
    if (!magaza.subscription_plans?.features_json?.analytics_advanced) {
      return yanit.status(403).json({ error: 'Bu özellik Premium üyelik gerektirir.', upgrade_required: true });
    }
    const { data: izlenenler, error: izlemeHatasi } = await supabaseAdmin.from('store_product_watchlist')
      .select('product_id').eq('store_id', magaza.id).eq('is_active', true).limit(200);
    if (izlemeHatasi) return yanit.status(503).json({ error: 'İzlenen ürünler alınamadı.' });
    const urunKimlikleri = [...new Set((izlenenler || []).map(kayit => kayit.product_id))];
    if (!urunKimlikleri.length) return yanit.json([]);
    const [piyasaSonucu, kendiSonucu, urunSonucu] = await Promise.all([
      supabaseAdmin.from('piyasa_ozeti_v1')
        .select('product_id,region_id,bolge_adi,ortalama_fiyat,magaza_sayisi,son_tarih')
        .in('product_id', urunKimlikleri).order('son_tarih', { ascending: false }).limit(200),
      supabaseAdmin.from('magaza_urun_son_fiyatlari_v1')
        .select('product_id,region_id,fiyat').eq('store_id', magaza.id)
        .in('product_id', urunKimlikleri).limit(500),
      supabaseAdmin.from('products').select('id,name,product_categories(name)').in('id', urunKimlikleri),
    ]);
    if (piyasaSonucu.error || kendiSonucu.error || urunSonucu.error) {
      return yanit.status(503).json({ error: 'Analiz verileri alınamadı. Veritabanı geçişi 019 gerekli olabilir.' });
    }
    const kendiHaritasi = new Map((kendiSonucu.data || [])
      .map(kayit => [`${kayit.product_id}:${kayit.region_id}`, Number(kayit.fiyat)]));
    const urunHaritasi = new Map((urunSonucu.data || []).map(urun => [urun.id, urun]));
    yanit.json((piyasaSonucu.data || []).map(kayit => {
      const kendiFiyati = kendiHaritasi.get(`${kayit.product_id}:${kayit.region_id}`);
      const ortalama = Number(kayit.ortalama_fiyat);
      return {
        ...kayit,
        urun: urunHaritasi.get(kayit.product_id) || null,
        kendi_fiyati: kendiFiyati ?? null,
        fark_yuzdesi: kendiFiyati == null || ortalama <= 0 ? null
          : Number((((kendiFiyati - ortalama) / ortalama) * 100).toFixed(2)),
      };
    }));
  }));

// ── Fatura geçmişi ────────────────────────────────────────────
router.get('/me/invoices', authenticate, requireRole('store_owner', 'admin'), asenkronRota(async (req, res) => {
  const { data: store } = await supabaseAdmin
    .from('stores')
    .select('id')
    .eq('owner_user_id', req.user.id)
    .eq('status', 'active')
    .single();

  if (!store) return res.status(404).json({ error: 'Mağaza bulunamadı.' });

  const { data, error } = await supabaseAdmin
    .from('invoices')
    .select('*')
    .eq('store_id', store.id)
    .order('invoice_date', { ascending: false });

  if (error) return res.status(500).json({ error: 'Faturalar alınamadı.' });
  res.json(data);
}));

module.exports = router;
