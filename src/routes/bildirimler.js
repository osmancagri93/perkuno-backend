const yonlendirici = require('express').Router();
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { asenkronRota } = require('../middleware/asenkron-rota');

yonlendirici.use(authenticate, requireRole('price_user', 'admin'));

yonlendirici.get('/', asenkronRota(async (istek, yanit) => {
  const [fiyatSonucu, odulSonucu] = await Promise.all([
    supabaseAdmin.from('price_entries')
      .select('id,status,created_at,urun_adi_serbest,products(name)')
      .eq('user_id', istek.user.id).order('created_at', { ascending: false }).limit(30),
    supabaseAdmin.from('rewards')
      .select('id,source_type,amount,credit,status,created_at')
      .eq('user_id', istek.user.id).order('created_at', { ascending: false }).limit(30),
  ]);
  if (fiyatSonucu.error || odulSonucu.error) {
    return yanit.status(503).json({ error: 'Bildirimler alınamadı.' });
  }
  const fiyatlar = (fiyatSonucu.data || []).map(kayit => ({
    id: `fiyat-${kayit.id}`,
    baslik: `Fiyat kaydı: ${kayit.status === 'approved' ? 'Onaylandı'
      : kayit.status === 'rejected' ? 'Reddedildi'
        : ['pending', 'needs_review'].includes(kayit.status) ? 'İncelemede' : 'Durum bilinmiyor'}`,
    aciklama: kayit.products?.name || kayit.urun_adi_serbest || 'Ürün',
    tarih: kayit.created_at,
    baglanti: 'price-history.html',
  }));
  const oduller = (odulSonucu.data || []).filter(kayit => kayit.status !== 'cancelled')
    .map(kayit => ({
      id: `odul-${kayit.id}`,
      baslik: `Ödül kaydı: ${kayit.status === 'paid' ? 'İşlendi'
        : kayit.status === 'approved' ? 'Onaylandı'
          : kayit.status === 'pending' ? 'İncelemede' : 'Durum bilinmiyor'}`,
      aciklama: `${Number(kayit.amount || 0).toLocaleString('tr-TR')} TL · ${Number(kayit.credit || 0)} kredi`,
      tarih: kayit.created_at,
      baglanti: 'rewards.html',
    }));
  yanit.json([...fiyatlar, ...oduller]
    .sort((sol, sag) => Date.parse(sag.tarih || 0) - Date.parse(sol.tarih || 0))
    .slice(0, 40));
}));

module.exports = yonlendirici;
