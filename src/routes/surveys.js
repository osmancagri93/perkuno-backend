// Anket route'ları
const router = require('express').Router();
const { body, param, query, validationResult } = require('express-validator');
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { runConsistencyCheck } = require('../utils/surveyConsistencyCheck');

// ── Yayındaki anketleri listele ───────────────────────────────
router.get('/',
  authenticate,
  [
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 50 }).toInt(),
    query('category').optional().trim(),
  ],
  async (req, res) => {
    const page  = req.query.page  || 1;
    const limit = req.query.limit || 10;
    const from  = (page - 1) * limit;
    const to    = from + limit - 1;

    // Kullanıcı profili (hedef kitle eşleşmesi için)
    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('sehir, dogum_tarihi, cinsiyet')
      .eq('id', req.user.id)
      .single();

    let queryBuilder = supabaseAdmin
      .from('surveys')
      .select('id, title, description, reward_amount, estimated_minutes, category, current_responses, max_responses', { count: 'exact' })
      .eq('status', 'published')
      .range(from, to);

    if (req.query.category) {
      queryBuilder = queryBuilder.eq('category', req.query.category);
    }

    // Şehir filtresi (null = herkese açık)
    if (profile?.sehir) {
      queryBuilder = queryBuilder.or(`target_city.is.null,target_city.eq.${profile.sehir}`);
    }

    const { data, error, count } = await queryBuilder;
    if (error) return res.status(500).json({ error: 'Anket listesi alınamadı.' });

    // Kullanıcının daha önce katıldığı anketleri işaretle
    const { data: participated } = await supabaseAdmin
      .from('survey_responses')
      .select('survey_id')
      .eq('user_id', req.user.id);

    const participatedIds = new Set((participated || []).map(r => r.survey_id));

    const enriched = data.map(s => ({
      ...s,
      already_participated: participatedIds.has(s.id),
      spots_left: s.max_responses ? s.max_responses - s.current_responses : null,
    }));

    res.json({ data: enriched, total: count, page, limit });
  }
);

// ── Anket detayı (sorularla birlikte) ────────────────────────
router.get('/:id',
  authenticate,
  [param('id').isInt()],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: 'Geçersiz anket ID.' });

    const { data: survey, error } = await supabaseAdmin
      .from('surveys')
      .select(`
        *,
        survey_questions (
          id, question_text, question_type, order_no, is_required, hint_text, validation_key,
          survey_options (id, option_text, option_value)
        )
      `)
      .eq('id', req.params.id)
      .eq('status', 'published')
      .single();

    if (error || !survey) return res.status(404).json({ error: 'Anket bulunamadı.' });

    // Soruları sırala
    survey.survey_questions?.sort((a, b) => a.order_no - b.order_no);

    // Kullanıcı daha önce katıldı mı?
    const { data: existing } = await supabaseAdmin
      .from('survey_responses')
      .select('id, status')
      .eq('survey_id', req.params.id)
      .eq('user_id', req.user.id)
      .single();

    res.json({ ...survey, user_response: existing || null });
  }
);

// ── Anket cevabı başlat ───────────────────────────────────────
router.post('/:id/start',
  authenticate,
  [param('id').isInt()],
  async (req, res) => {
    const surveyId = parseInt(req.params.id);

    // Daha önce başlatıldı mı?
    const { data: existing } = await supabaseAdmin
      .from('survey_responses')
      .select('id, status')
      .eq('survey_id', surveyId)
      .eq('user_id', req.user.id)
      .single();

    if (existing) {
      if (existing.status === 'approved') {
        return res.status(409).json({ error: 'Bu anketi zaten tamamladınız.' });
      }
      return res.json({ response_id: existing.id, resumed: true });
    }

    // Anket kapasitesi kontrol
    const { data: survey } = await supabaseAdmin
      .from('surveys')
      .select('max_responses, current_responses, status')
      .eq('id', surveyId)
      .single();

    if (!survey || survey.status !== 'published') {
      return res.status(404).json({ error: 'Anket bulunamadı veya yayında değil.' });
    }

    if (survey.max_responses && survey.current_responses >= survey.max_responses) {
      return res.status(410).json({ error: 'Bu anket için katılım kotası doldu.' });
    }

    const { data, error } = await supabaseAdmin
      .from('survey_responses')
      .insert({ survey_id: surveyId, user_id: req.user.id, status: 'in_progress' })
      .select()
      .single();

    if (error) return res.status(500).json({ error: 'Anket başlatılamadı.' });
    res.status(201).json({ response_id: data.id, resumed: false });
  }
);

// ── Anket cevabı gönder ───────────────────────────────────────
router.post('/:id/submit',
  authenticate,
  [
    param('id').isInt(),
    body('response_id').isInt(),
    body('answers').isArray({ min: 1 }),
    body('answers.*.question_id').isInt(),
    body('time_spent_sec').optional().isInt({ min: 0 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ error: 'Doğrulama hatası.', details: errors.array() });
    }

    const surveyId   = parseInt(req.params.id);
    const { response_id, answers, time_spent_sec } = req.body;

    // Yanıt bu kullanıcıya ait mi?
    const { data: response } = await supabaseAdmin
      .from('survey_responses')
      .select('id, status, survey_id')
      .eq('id', response_id)
      .eq('user_id', req.user.id)
      .single();

    if (!response || response.survey_id !== surveyId) {
      return res.status(404).json({ error: 'Yanıt kaydı bulunamadı.' });
    }

    if (response.status !== 'in_progress') {
      return res.status(409).json({ error: 'Bu yanıt zaten gönderilmiş.' });
    }

    // Cevapları kaydet
    const answerRows = answers.map(a => ({
      response_id:  response_id,
      question_id:  a.question_id,
      answer_value: a.answer_value !== undefined ? String(a.answer_value) : null,
      answer_text:  a.answer_text  || null,
    }));

    const { error: answerError } = await supabaseAdmin
      .from('survey_answers')
      .insert(answerRows);

    if (answerError) return res.status(500).json({ error: 'Cevaplar kaydedilemedi.' });

    // Tutarlılık kontrolü çalıştır
    const { data: survey } = await supabaseAdmin
      .from('surveys')
      .select('reward_amount')
      .eq('id', surveyId)
      .single();

    const { data: rules } = await supabaseAdmin
      .from('survey_consistency_rules')
      .select('*')
      .or(`survey_id.is.null,survey_id.eq.${surveyId}`);

    const { data: questions } = await supabaseAdmin
      .from('survey_questions')
      .select('id, validation_key')
      .eq('survey_id', surveyId);

    const consistencyResult = runConsistencyCheck({
      answers,
      rules: rules || [],
      questions: questions || [],
      time_spent_sec,
    });

    // Yanıtı güncelle
    const newStatus = consistencyResult.score < 50 ? 'pending_review' : 'pending_review';
    // Her yanıt manuel onaydan geçer; faz 1 = kural tabanlı bayrak + manuel kontrol

    await supabaseAdmin
      .from('survey_responses')
      .update({
        completed_at:      new Date().toISOString(),
        status:            newStatus,
        consistency_score: consistencyResult.score,
        time_spent_sec,
      })
      .eq('id', response_id);

    // Bayrak varsa review_flags tablosuna yaz
    if (consistencyResult.flags.length > 0) {
      await supabaseAdmin.from('review_flags').insert(
        consistencyResult.flags.map(f => ({
          item_type: 'survey_response',
          item_id:   String(response_id),
          flag_type: f.flag_type,
          severity:  f.severity,
          message:   f.message,
        }))
      );
    }

    // Denetim kuyruğuna ekle
    await supabaseAdmin.from('verification_queue').insert({
      item_type: 'survey_response',
      item_id:   String(response_id),
      priority:  consistencyResult.score < 50 ? 2 : 5,
    });

    // Gamification eventi
    await supabaseAdmin.from('gamification_events').insert({
      user_id:    req.user.id,
      event_type: 'survey_completed',
      related_id: String(response_id),
      points:     Math.round(consistencyResult.score / 10),
    });

    res.json({
      message:           'Cevaplarınız alındı, incelemeye alındı.',
      consistency_score: consistencyResult.score,
      flags_count:       consistencyResult.flags.length,
      reward_pending:    survey?.reward_amount || 0,
    });
  }
);

// ── Admin: Anket oluştur ──────────────────────────────────────
router.post('/',
  authenticate,
  requireRole('admin'),
  [
    body('title').trim().notEmpty().isLength({ max: 300 }),
    body('reward_amount').isFloat({ min: 0 }),
    body('estimated_minutes').optional().isInt({ min: 1 }),
    body('category').optional().trim(),
    body('target_city').optional().trim(),
    body('target_age_min').optional().isInt({ min: 0, max: 120 }),
    body('target_age_max').optional().isInt({ min: 0, max: 120 }),
    body('max_responses').optional().isInt({ min: 1 }),
    body('questions').isArray({ min: 1 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ error: 'Doğrulama hatası.', details: errors.array() });
    }

    const { questions, ...surveyData } = req.body;
    surveyData.status = 'draft';

    const { data: survey, error: surveyError } = await supabaseAdmin
      .from('surveys')
      .insert(surveyData)
      .select()
      .single();

    if (surveyError) return res.status(500).json({ error: 'Anket oluşturulamadı.' });

    // Soruları kaydet
    const questionRows = questions.map((q, i) => ({
      survey_id:      survey.id,
      question_text:  q.question_text,
      question_type:  q.question_type,
      order_no:       q.order_no ?? i + 1,
      is_required:    q.is_required ?? true,
      validation_key: q.validation_key || null,
      hint_text:      q.hint_text || null,
    }));

    const { data: savedQuestions, error: qError } = await supabaseAdmin
      .from('survey_questions')
      .insert(questionRows)
      .select();

    if (qError) return res.status(500).json({ error: 'Sorular kaydedilemedi.' });

    // Seçenekleri kaydet
    const optionRows = [];
    questions.forEach((q, i) => {
      if (q.options?.length) {
        const savedQ = savedQuestions[i];
        q.options.forEach(o => {
          optionRows.push({
            question_id:  savedQ.id,
            option_text:  o.option_text,
            option_value: o.option_value || o.option_text,
          });
        });
      }
    });

    if (optionRows.length) {
      await supabaseAdmin.from('survey_options').insert(optionRows);
    }

    // Admin aksiyonu kaydet
    await supabaseAdmin.from('admin_actions').insert({
      admin_user_id: req.user.id,
      action_type:   'create_survey',
      entity_type:   'survey',
      entity_id:     String(survey.id),
    });

    res.status(201).json(survey);
  }
);

// ── Admin: Anketi yayınla ─────────────────────────────────────
router.patch('/:id/publish',
  authenticate,
  requireRole('admin'),
  async (req, res) => {
    const { data, error } = await supabaseAdmin
      .from('surveys')
      .update({ status: 'published', published_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error || !data) return res.status(404).json({ error: 'Anket bulunamadı.' });
    res.json(data);
  }
);

module.exports = router;
