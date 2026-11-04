const router = require('express').Router();
const { query, validationResult } = require('express-validator');
const { supabaseAdmin } = require('../config/supabase');
const { authenticate } = require('../middleware/auth');
const { asenkronRota } = require('../middleware/asenkron-rota');

router.use(authenticate);

router.get('/kategoriler', asenkronRota(async (_req, res) => {
  const { data, error } = await supabaseAdmin.from('product_categories')
    .select('id,name,parent_id').order('name').limit(500);
  if (error) return res.status(503).json({ error: 'Ürün kategorileri alınamadı.' });
  res.json(data || []);
}));

router.get('/urunler', [
  query('q').optional().isString().isLength({ max: 100 }),
  query('page').optional().isInt({ min: 1, max: 10000 }).toInt(),
  query('category_id').optional().isInt({ min: 1 }).toInt(),
  query('region_id').optional().isInt({ min: 1 }).toInt(),
], asenkronRota(async (req, res) => {
  const hatalar = validationResult(req);
  if (!hatalar.isEmpty()) return res.status(422).json({ error: 'Geçersiz arama.' });
  const page = req.query.page || 1;
  const limit = 50;
  let sorgu = supabaseAdmin.from('products')
    .select('id,name,brand,barcode,unit_size,category_id,product_categories(name)', { count: 'exact' })
    .order('name').range((page - 1) * limit, page * limit - 1);
  const arama = String(req.query.q || '').trim();
  if (arama) sorgu = sorgu.ilike('name', `%${arama.replace(/[%_]/g, '\\$&')}%`);
  if (req.query.category_id) sorgu = sorgu.eq('category_id', req.query.category_id);
  const { data, count, error } = await sorgu;
  if (error) return res.status(503).json({ error: 'Ürün kataloğu alınamadı.' });
  let fiyatlar = [];
  if (req.query.region_id && data?.length) {
    const sonuc = await supabaseAdmin.from('urun_bolge_guncel_fiyatlari_v1')
      .select('product_id,region_id,fiyat,entry_date,store_name')
      .eq('region_id', req.query.region_id).in('product_id', data.map(urun => urun.id));
    if (sonuc.error) return res.status(503).json({ error: 'Bölgesel fiyatlar alınamadı. Veritabanı geçişi 019 gerekli olabilir.' });
    fiyatlar = sonuc.data || [];
  }
  const fiyatHaritasi = new Map(fiyatlar.map(fiyat => [fiyat.product_id, fiyat]));
  res.json({ data: (data || []).map(urun => ({ ...urun,
    guncel_fiyat: fiyatHaritasi.get(urun.id) || null })), total: count || 0, page, limit });
}));

router.get('/urunler/:id', [
  query('region_id').optional().isInt({ min: 1 }).toInt(),
], asenkronRota(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1 || !validationResult(req).isEmpty()) {
    return res.status(422).json({ error: 'Ürün veya bölge geçersiz.' });
  }
  const { data: urun, error: urunHatasi } = await supabaseAdmin.from('products')
    .select('id,name,brand,barcode,unit_size,category_id,product_categories(name)')
    .eq('id', id).maybeSingle();
  if (urunHatasi) return res.status(503).json({ error: 'Ürün alınamadı.' });
  if (!urun) return res.status(404).json({ error: 'Ürün bulunamadı.' });
  let sorgu = supabaseAdmin.from('urun_bolge_guncel_fiyatlari_v1')
    .select('region_id,fiyat,entry_date,store_name,bolge_adi,sehir,ilce')
    .eq('product_id', id).order('entry_date', { ascending: false }).limit(100);
  if (req.query.region_id) sorgu = sorgu.eq('region_id', req.query.region_id);
  const { data: fiyatlar, error: fiyatHatasi } = await sorgu;
  if (fiyatHatasi) return res.status(503).json({ error: 'Bölgesel fiyatlar alınamadı. Veritabanı geçişi 019 gerekli olabilir.' });
  res.json({ ...urun, fiyatlar: fiyatlar || [] });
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
