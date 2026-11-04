const router = require('express').Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { asenkronRota } = require('../middleware/asenkron-rota');

router.use(authenticate, requireRole('price_user', 'admin'));

router.get('/', asenkronRota(async (istek, yanit) => {
  const { data, error } = await supabaseAdmin.rpc('gorev_durumlari_v1', {
    p_kullanici_id: istek.user.id,
  });
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) {
      return yanit.status(503).json({ error: 'Görev sistemi için veritabanı geçişi 019 gerekli.', code: 'MIGRATION_REQUIRED' });
    }
    console.error('[gorev_durumlari_v1]', error);
    return yanit.status(503).json({ error: 'Görevler alınamadı.' });
  }
  yanit.json(data || []);
}));

router.post('/:id/claim', asenkronRota(async (istek, yanit) => {
  const gorevId = Number(istek.params.id);
  if (!Number.isSafeInteger(gorevId) || gorevId < 1) {
    return yanit.status(422).json({ error: 'Görev kimliği geçersiz.' });
  }
  const { data, error } = await supabaseAdmin.rpc('gorev_odulunu_al_v1', {
    p_kullanici_id: istek.user.id,
    p_gorev_id: gorevId,
  });
  if (error) {
    const kod = ['TASK_NOT_FOUND', 'TASK_NOT_READY', 'TASK_ALREADY_CLAIMED']
      .find(deger => error.message?.includes(deger));
    if (kod) return yanit.status(kod === 'TASK_NOT_FOUND' ? 404 : 409)
      .json({ error: kod === 'TASK_NOT_FOUND' ? 'Görev bulunamadı.'
        : kod === 'TASK_NOT_READY' ? 'Görev henüz tamamlanmadı.'
          : 'Bu görev ödülü zaten alındı.', code: kod });
    if (['PGRST202', '42883'].includes(error.code)) {
      return yanit.status(503).json({ error: 'Görev sistemi için veritabanı geçişi 019 gerekli.', code: 'MIGRATION_REQUIRED' });
    }
    console.error('[gorev_odulunu_al_v1]', error);
    return yanit.status(503).json({ error: 'Görev ödülü alınamadı.' });
  }
  yanit.json({ message: 'Görev ödülü hesabınıza eklendi.', ...data });
}));

router.get('/events', asenkronRota(async (istek, yanit) => {
  const { data, error } = await supabaseAdmin.from('gamification_events')
    .select('id,event_type,related_id,points,created_at')
    .eq('user_id', istek.user.id)
    .order('created_at', { ascending: false }).limit(20);
  if (error) return yanit.status(503).json({ error: 'Etkinlikler alınamadı.' });
  yanit.json(data || []);
}));

module.exports = router;
