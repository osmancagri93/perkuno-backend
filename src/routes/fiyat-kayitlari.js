// Fiyat girişi route'ları
const router = require('express').Router();
const { body, query, param, validationResult } = require('express-validator');
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { checkPriceOutlier } = require('../utils/priceConsistencyCheck');
const { asenkronRota } = require('../middleware/asenkron-rota');

function bugununTarihi() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

// ── Fiyat girişi listele (kendi girişleri) ───────────────────
router.get('/',
  authenticate,
  requireRole('price_user', 'admin', 'verifier'),
  [
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
    query('status').optional().isIn(['pending','approved','rejected','needs_review']),
    query('store_id').optional().isUUID(),
    query('region_id').optional().isInt({ min: 1 }).toInt(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(422).json({ error: 'Geçersiz parametre.' });

    const page  = req.query.page  || 1;
    const limit = req.query.limit || 20;
    const from  = (page - 1) * limit;
    const to    = from + limit - 1;

    let queryBuilder = supabaseAdmin
      .from('price_entries')
      .select(`
        *,
        products(name, brand, unit_size),
        stores(store_name),
        regions(bolge_adi)
      `, { count: 'exact' })
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (req.query.status) queryBuilder = queryBuilder.eq('status', req.query.status);
    if (req.query.store_id) queryBuilder = queryBuilder.eq('store_id', req.query.store_id);
    if (req.query.region_id) queryBuilder = queryBuilder.eq('region_id', req.query.region_id);

    const { data, error, count } = await queryBuilder;
    if (error) return res.status(500).json({ error: 'Veri alınamadı.' });
    const kayitlar = data || [];
    if (kayitlar.length) {
      const { data: oduller, error: odulHatasi } = await supabaseAdmin.from('rewards')
        .select('source_id,amount,status').eq('user_id', req.user.id)
        .eq('source_type', 'price_entry').in('source_id', kayitlar.map(kayit => kayit.id));
      if (odulHatasi) return res.status(503).json({ error: 'Fiyat ödülleri alınamadı.' });
      const odulHaritasi = new Map((oduller || []).filter(odul => odul.status !== 'cancelled')
        .map(odul => [odul.source_id, Number(odul.amount)]));
      kayitlar.forEach(kayit => { kayit.reward_amount = odulHaritasi.get(kayit.id) || 0; });
    }
    res.json({ data: kayitlar, total: count || 0, page, limit });
  }
);

// ── Fiyat girişi oluştur ─────────────────────────────────────
router.post('/',
  authenticate,
  requireRole('price_user', 'admin'),
  [
    body('fiyat').isFloat({ min: 0.01 }).withMessage('Geçerli bir fiyat girin.'),
    body('request_id').isUUID().withMessage('Kayıt anahtarı gerekli.'),
    body('entry_date').optional().isDate(),
    body('store_id').isUUID().withMessage('Mağaza seçin.'),
    body('region_id').isInt({ min: 1 }).withMessage('Bölge seçin.').toInt(),
    body('branch_id').optional().isInt({ min: 1 }).toInt(),
    body('product_id').optional().isInt({ min: 1 }).toInt(),
    body('urun_adi_serbest').optional().trim().isLength({ min: 2, max: 255 }),
    body('marka_serbest').optional().trim().isLength({ max: 100 }),
    body('not_field').optional().trim().isLength({ max: 500 }),
    body('para_birimi').optional().isIn(['TRY', 'USD', 'EUR']),
  ],
  asenkronRota(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ error: 'Doğrulama hatası.', details: errors.array() });
    }

    const {
      fiyat, request_id, entry_date, store_id, branch_id, region_id,
      product_id, urun_adi_serbest, marka_serbest,
      not_field, para_birimi,
    } = req.body;

    if (!product_id && !urun_adi_serbest) {
      return res.status(422).json({ error: 'Bir ürün seçin veya ürün adını yazın.' });
    }
    const [magazaSonucu, bolgeSonucu, urunSonucu, subeSonucu] = await Promise.all([
      supabaseAdmin.from('stores').select('id').eq('id', store_id).eq('status', 'active').maybeSingle(),
      supabaseAdmin.from('regions').select('id').eq('id', region_id).maybeSingle(),
      product_id
        ? supabaseAdmin.from('products').select('id').eq('id', product_id).maybeSingle()
        : Promise.resolve({ data: true }),
      branch_id
        ? supabaseAdmin.from('store_branches').select('id,store_id,region_id').eq('id', branch_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    if (magazaSonucu.error || bolgeSonucu.error || urunSonucu.error || subeSonucu.error) {
      return res.status(503).json({ error: 'Fiyat bilgileri doğrulanamadı.' });
    }
    if (!magazaSonucu.data || !bolgeSonucu.data || !urunSonucu.data) {
      return res.status(422).json({ error: 'Ürün, mağaza veya bölge bulunamadı.' });
    }
    if (branch_id && (!subeSonucu.data || subeSonucu.data.store_id !== store_id ||
        subeSonucu.data.region_id !== region_id)) {
      return res.status(422).json({ error: 'Şube, seçilen mağaza ve bölgeyle eşleşmiyor.' });
    }

    // Ürün ID varsa fiyat aykırılığı ön kontrolü
    let verificationScore = 100;
    let status = 'pending';

    if (product_id && store_id) {
      const outlierResult = await checkPriceOutlier({
        product_id,
        store_id,
        region_id,
        fiyat,
      });
      verificationScore = outlierResult.score;
      if (outlierResult.isOutlier) status = 'needs_review';
    }

    const { data, error } = await supabaseAdmin.rpc('fiyat_kaydi_olustur_v1', {
      p_user_id: req.user.id,
      p_request_id: request_id,
      p_fiyat: fiyat,
      p_store_id: store_id,
      p_branch_id: branch_id || null,
      p_region_id: region_id,
      p_product_id: product_id || null,
      p_urun_adi_serbest: urun_adi_serbest || null,
      p_marka_serbest: marka_serbest || null,
      p_not_field: not_field || null,
      p_entry_date: entry_date || bugununTarihi(),
      p_para_birimi: para_birimi || 'TRY',
      p_verification_score: verificationScore,
      p_needs_review: status === 'needs_review',
    });
    if (error) {
      if (['PGRST202', '42883'].includes(error.code)) {
        return res.status(503).json({ error: 'Fiyat kayıt geçişi kurulu değil. Yöneticiye bildirin.' });
      }
      if (error.message?.includes('REQUEST_ID_REUSED')) {
        return res.status(409).json({ error: 'Kayıt anahtarı farklı bir girişte kullanılmış.' });
      }
      if (error.code === '22023') return res.status(422).json({ error: 'Fiyat bilgileri geçersiz.' });
      if (error.code === '42501') return res.status(403).json({ error: 'Fiyat kaydı yetkisi bulunamadı.' });
      console.error('[fiyat_kaydi_olustur_v1]', error);
      return res.status(500).json({ error: 'Fiyat girişi kaydedilemedi.' });
    }
    res.status(data.repeated ? 200 : 201).json(data);
  })
);

// ── Günlük özet (dashboard için) — /:id'den ÖNCE tanımlanmalı ─
router.get('/summary/today',
  authenticate,
  async (req, res) => {
    const today = bugununTarihi();

    const { data, error } = await supabaseAdmin
      .from('price_entries')
      .select('id, fiyat, status, created_at')
      .eq('user_id', req.user.id)
      .eq('entry_date', today);

    if (error) return res.status(500).json({ error: 'Özet alınamadı.' });

    const summary = {
      total:       data.length,
      approved:    data.filter(e => e.status === 'approved').length,
      pending:     data.filter(e => e.status === 'pending').length,
      rejected:    data.filter(e => e.status === 'rejected').length,
      needs_review: data.filter(e => e.status === 'needs_review').length,
    };

    res.json(summary);
  }
);

// ── Tek fiyat girişi getir ───────────────────────────────────
router.get('/:id',
  authenticate,
  [param('id').isUUID()],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: 'Geçersiz ID.' });

    const { data, error } = await supabaseAdmin
      .from('price_entries')
      .select(`
        *,
        products(name, brand, barcode, unit_size, product_categories(name)),
        stores(store_name, sehir),
        store_branches(sube_adi, ilce),
        regions(bolge_adi),
        price_entry_reviews(decision, not_field, reviewed_at, profiles(ad, soyad))
      `)
      .eq('id', req.params.id)
      .eq('user_id', req.user.id)
      .single();

    if (error || !data) return res.status(404).json({ error: 'Kayıt bulunamadı.' });
    res.json(data);
  }
);

module.exports = router;
