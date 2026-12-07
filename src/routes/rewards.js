// Ödül route'ları
const router = require('express').Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { odulOzetiniGetir } = require('../domain/odul-ozeti');

function sayisalToplam(kayitlar, alan) {
  return kayitlar.reduce((toplam, kayit) => toplam + Number(kayit[alan] || 0), 0);
}

function pozitifTamSayi(deger, varsayilan, enFazla) {
  if (deger === undefined) return varsayilan;
  if (typeof deger !== 'string' || !/^[1-9]\d*$/.test(deger)) return null;
  const sayi = Number(deger);
  return Number.isSafeInteger(sayi) && sayi <= enFazla ? sayi : null;
}

// ── Kullanıcının ödül geçmişi ─────────────────────────────────
router.get('/', authenticate, async (req, res) => {
  const page = pozitifTamSayi(req.query.page, 1, 1000000);
  const limit = pozitifTamSayi(req.query.limit, 20, 100);
  if (!page || !limit || !Number.isSafeInteger((page - 1) * limit)) {
    return res.status(422).json({ error: 'Geçersiz ödül sayfası veya sayfa boyutu.' });
  }
  try {
    const { data, error, count } = await supabaseAdmin
      .from('rewards')
      .select('*', { count: 'exact' })
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range((page - 1) * limit, page * limit - 1);
    if (error) throw error;
    if (!Array.isArray(data) || !Number.isSafeInteger(count)) {
      throw new TypeError('Ödül sayfası eksik döndü.');
    }
    if (data.length > limit || (page - 1) * limit + data.length < count && data.length < limit) {
      throw new TypeError('Ödül sayfası kısmi döndü.');
    }
    res.json({ data, total: count, page, limit, complete: true });
  } catch (error) {
    console.error('[fiyat-rewards]', error);
    res.status(503).json({ error: 'Ödül geçmişi eksiksiz alınamadı. Lütfen yeniden deneyin.' });
  }
});

// ── Özet (toplam kazanç, bekleyen vb.) ───────────────────────
router.get('/summary', authenticate, async (req, res) => {
  try {
    res.json(await odulOzetiniGetir(supabaseAdmin, req.user.id));
  } catch (error) {
    console.error('[fiyat-rewards-summary]', error);
    res.status(503).json({ error: 'Ödül özeti eksiksiz hesaplanamadı. Lütfen yeniden deneyin.' });
  }
});

// ── Admin: Ödülü onayla / iptal et ───────────────────────────
router.patch('/:id/status',
  authenticate,
  requireRole('admin'),
  async (req, res) => {
    const { status } = req.body;
    if (!['approved', 'paid', 'cancelled'].includes(status)) {
      return res.status(422).json({ error: 'Geçersiz durum.' });
    }

    const { data, error } = await supabaseAdmin
      .from('rewards')
      .update({ status })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error || !data) return res.status(404).json({ error: 'Ödül kaydı bulunamadı.' });
    res.json(data);
  }
);

module.exports = router;
module.exports.sayisalToplam = sayisalToplam;
