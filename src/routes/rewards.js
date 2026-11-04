// Ödül route'ları
const router = require('express').Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');

function sayisalToplam(kayitlar, alan) {
  return kayitlar.reduce((toplam, kayit) => toplam + Number(kayit[alan] || 0), 0);
}

// ── Kullanıcının ödül geçmişi ─────────────────────────────────
router.get('/', authenticate, async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from('rewards')
    .select('*')
    .eq('user_id', req.user.id)
    .order('created_at', { ascending: false });

  if (error) return res.status(500).json({ error: 'Ödüller alınamadı.' });
  res.json(data);
});

// ── Özet (toplam kazanç, bekleyen vb.) ───────────────────────
router.get('/summary', authenticate, async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from('rewards')
    .select('amount, credit, status, created_at')
    .eq('user_id', req.user.id);

  if (error) return res.status(500).json({ error: 'Özet alınamadı.' });

  const today   = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const paid = data.filter(r => r.status === 'paid');

  const summary = {
    total_earned:   sayisalToplam(paid, 'amount'),
    pending_amount: sayisalToplam(data.filter(r => r.status === 'pending' || r.status === 'approved'), 'amount'),
    today_earned:   sayisalToplam(paid.filter(r => (r.created_at || '').slice(0, 10) === today), 'amount'),
    weekly_earned:  sayisalToplam(paid.filter(r => (r.created_at || '').slice(0, 10) >= weekAgo), 'amount'),
    total_credit:   sayisalToplam(data, 'credit'),
    total_rewards:  data.length,
  };

  res.json(summary);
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
