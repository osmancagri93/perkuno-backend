// Admin denetim paneli route'ları
const router = require('express').Router();
const { query, param, body, validationResult } = require('express-validator');
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');

// Tüm admin route'larında admin veya verifier rolü gerekir
router.use(authenticate, requireRole('admin', 'verifier'));

// ── Denetim kuyruğu ───────────────────────────────────────────
router.get('/queue',
  [
    query('type').optional().isIn(['price_entry','survey_response']),
    query('status').optional().isIn(['waiting','in_review','completed']),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  ],
  async (req, res) => {
    const page  = req.query.page  || 1;
    const limit = req.query.limit || 20;
    const from  = (page - 1) * limit;
    const to    = from + limit - 1;

    let q = supabaseAdmin
      .from('verification_queue')
      .select('*', { count: 'exact' })
      .order('priority', { ascending: true })
      .order('created_at', { ascending: true })
      .range(from, to);

    if (req.query.type)   q = q.eq('item_type', req.query.type);
    if (req.query.status) q = q.eq('status', req.query.status);
    else                  q = q.neq('status', 'completed');

    const { data, error, count } = await q;
    if (error) return res.status(500).json({ error: 'Kuyruk alınamadı.' });

    res.json({ data, total: count, page, limit });
  }
);

// ── Fiyat girişi onayla / reddet ──────────────────────────────
router.post('/price-entries/:id/review',
  [
    param('id').isUUID(),
    body('decision').isIn(['approved', 'rejected', 'needs_revision']),
    body('not_field').optional().trim().isLength({ max: 500 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ error: 'Doğrulama hatası.', details: errors.array() });
    }

    const { id } = req.params;
    const { decision, not_field } = req.body;

    // Fiyat girişini güncelle
    const newStatus = decision === 'approved' ? 'approved'
                    : decision === 'rejected'  ? 'rejected'
                    : 'needs_review';

    const { error: updateError } = await supabaseAdmin
      .from('price_entries')
      .update({ status: newStatus, rejection_reason: not_field || null })
      .eq('id', id);

    if (updateError) return res.status(500).json({ error: 'Güncelleme başarısız.' });

    // Denetim kaydı ekle
    await supabaseAdmin.from('price_entry_reviews').insert({
      price_entry_id:   id,
      reviewer_user_id: req.user.id,
      decision,
      not_field: not_field || null,
    });

    // Onaylandıysa ödül oluştur
    if (decision === 'approved') {
      const { data: entry } = await supabaseAdmin
        .from('price_entries')
        .select('user_id')
        .eq('id', id)
        .single();

      if (entry) {
        await supabaseAdmin.from('rewards').insert({
          user_id:     entry.user_id,
          source_type: 'price_entry',
          source_id:   id,
          amount:      10.00, // MVP'de sabit; ileride planlardan gelir
          credit:      100,
          status:      'approved',
        });
      }
    }

    // Kuyruğu güncelle
    await supabaseAdmin
      .from('verification_queue')
      .update({ status: 'completed', assigned_reviewer_id: req.user.id })
      .eq('item_type', 'price_entry')
      .eq('item_id', id);

    // Admin aksiyon kaydı
    await supabaseAdmin.from('admin_actions').insert({
      admin_user_id: req.user.id,
      action_type:   `review_price_${decision}`,
      entity_type:   'price_entry',
      entity_id:     id,
    });

    res.json({ message: `Fiyat girişi "${decision}" olarak işlendi.` });
  }
);

// ── Anket cevabı onayla / reddet ──────────────────────────────
router.post('/survey-responses/:id/review',
  [
    param('id').isInt(),
    body('decision').isIn(['approved', 'rejected']),
    body('not_field').optional().trim().isLength({ max: 500 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ error: 'Doğrulama hatası.', details: errors.array() });
    }

    const { id }              = req.params;
    const { decision, not_field } = req.body;

    const { data: response, error: fetchError } = await supabaseAdmin
      .from('survey_responses')
      .select('user_id, survey_id, surveys(reward_amount)')
      .eq('id', id)
      .single();

    if (fetchError || !response) return res.status(404).json({ error: 'Yanıt bulunamadı.' });

    await supabaseAdmin
      .from('survey_responses')
      .update({ status: decision === 'approved' ? 'approved' : 'rejected' })
      .eq('id', id);

    // Onaylandıysa ödül oluştur
    if (decision === 'approved') {
      const rewardAmount = response.surveys?.reward_amount || 0;
      if (rewardAmount > 0) {
        await supabaseAdmin.from('rewards').insert({
          user_id:     response.user_id,
          source_type: 'survey',
          source_id:   id,
          amount:      rewardAmount,
          credit:      Math.round(rewardAmount * 10),
          status:      'approved',
        });
      }
    }

    // Kuyruğu güncelle
    await supabaseAdmin
      .from('verification_queue')
      .update({ status: 'completed', assigned_reviewer_id: req.user.id })
      .eq('item_type', 'survey_response')
      .eq('item_id', String(id));

    await supabaseAdmin.from('admin_actions').insert({
      admin_user_id: req.user.id,
      action_type:   `review_survey_${decision}`,
      entity_type:   'survey_response',
      entity_id:     String(id),
    });

    res.json({ message: `Anket yanıtı "${decision}" olarak işlendi.` });
  }
);

// ── Genel istatistikler (admin dashboard) ────────────────────
router.get('/stats', async (req, res) => {
  const [priceStats, surveyStats, userStats, rewardStats] = await Promise.all([
    supabaseAdmin.from('price_entries').select('status', { count: 'exact', head: false }),
    supabaseAdmin.from('survey_responses').select('status', { count: 'exact', head: false }),
    supabaseAdmin.from('profiles').select('id', { count: 'exact', head: false }),
    supabaseAdmin.from('rewards').select('amount, status'),
  ]);

  const priceByStatus = {};
  (priceStats.data || []).forEach(e => {
    priceByStatus[e.status] = (priceByStatus[e.status] || 0) + 1;
  });

  const surveyByStatus = {};
  (surveyStats.data || []).forEach(e => {
    surveyByStatus[e.status] = (surveyByStatus[e.status] || 0) + 1;
  });

  const totalPendingRewards = (rewardStats.data || [])
    .filter(r => r.status === 'approved')
    .reduce((s, r) => s + (r.amount || 0), 0);

  res.json({
    users: { total: userStats.count || 0 },
    price_entries: priceByStatus,
    survey_responses: surveyByStatus,
    rewards: { pending_payment: totalPendingRewards },
  });
});

// ── Bayrakları listele ─────────────────────────────────────────
router.get('/flags',
  [
    query('type').optional().isIn(['price_entry','survey_response']),
    query('severity').optional().isIn(['low','medium','high']),
    query('resolved').optional().isIn(['true','false']),
  ],
  async (req, res) => {
    let q = supabaseAdmin
      .from('review_flags')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);

    if (req.query.type)     q = q.eq('item_type', req.query.type);
    if (req.query.severity) q = q.eq('severity', req.query.severity);
    if (req.query.resolved !== undefined) {
      q = q.eq('is_resolved', req.query.resolved === 'true');
    }

    const { data, error } = await q;
    if (error) return res.status(500).json({ error: 'Bayraklar alınamadı.' });
    res.json(data);
  }
);

module.exports = router;
