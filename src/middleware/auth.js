// JWT / Supabase token doğrulama middleware'i
const { supabaseAdmin } = require('../config/supabase');
const { yasalOnayAyarlari, kullaniciOnayDurumu, onayGerekliYaniti } =
  require('../domain/legal-consent');

/**
 * İstek başlığındaki Bearer token'ı doğrular.
 * Başarılıysa req.user'a kullanıcı bilgisini ekler.
 */
async function authenticate(req, res, next) {
  try {
    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1];
    if (!token) return res.status(401).json({ error: 'Yetkilendirme başlığı eksik.' });
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !data?.user) {
      return res.status(401).json({ error: 'Geçersiz veya süresi dolmuş token.' });
    }
    req.user = data.user;
    const yol = req.originalUrl.split('?')[0];
    const onayYolu = /\/auth\/(?:consent|consent-status|logout)\/?$/.test(yol);
    const ayarlar = yasalOnayAyarlari();
    if (ayarlar.enabled && !onayYolu) {
      if (!ayarlar.configured) {
        return res.status(503).json({ error: 'Yasal belge ayarları eksik.' });
      }
      let durum;
      try { durum = await kullaniciOnayDurumu(supabaseAdmin, req.user, ayarlar); }
      catch (hata) {
        console.error('[perkuno-yasal-onay]', hata);
        return res.status(503).json({ error: 'Yasal belge onay durumu alınamadı.' });
      }
      if (durum.required) return res.status(428).json(onayGerekliYaniti(ayarlar));
    }
    next();
  } catch (hata) { next(hata); }
}

/**
 * Kullanıcının belirli bir role sahip olup olmadığını kontrol eder.
 * @param  {...string} roles - Gerekli roller (en az biri yeterli)
 */
function requireRole(...roles) {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Kimlik doğrulaması gerekli.' });
    }

    try {
      const { data, error } = await supabaseAdmin
        .from('user_roles').select('roles(role_name)').eq('user_id', req.user.id);
      if (error) return res.status(503).json({ error: 'Rol bilgisi alınamadı.' });
      const userRoles = (data || []).map(r => r.roles?.role_name).filter(Boolean);
      if (!roles.some(r => userRoles.includes(r))) {
        return res.status(403).json({ error: 'Bu işlem için yetkiniz yok.' });
      }
      req.userRoles = userRoles;
      next();
    } catch (hata) { next(hata); }
  };
}

module.exports = { authenticate, requireRole };
