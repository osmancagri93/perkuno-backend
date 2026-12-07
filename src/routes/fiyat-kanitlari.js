const yonlendirici = require('express').Router();
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { asenkronRota } = require('../middleware/asenkron-rota');
const { fotografiHazirla } = require('../utils/fotograf-isleme');

const KOVA = 'perkuno-fiyat-kanitlari';
const TURLER = new Set(['urun_onu', 'raf_etiketi']);
const KIMLIK = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dosyaAl = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024, files: 1 },
}).single('foto');

function dosyayiAl(istek, yanit, devam) {
  dosyaAl(istek, yanit, hata => {
    if (!hata) return devam();
    if (hata.code === 'LIMIT_FILE_SIZE') return yanit.status(413).json({ error: 'Fotoğraf 6 MB sınırını aşıyor.' });
    return yanit.status(422).json({ error: 'Fotoğraf yüklenemedi.' });
  });
}

async function fiyatSahipliginiDogrula(istek, yanit, duzenlenebilir = false) {
  const { data, error } = await supabaseAdmin.from('price_entries')
    .select('id,user_id,status').eq('id', istek.params.id).maybeSingle();
  if (error) { yanit.status(503).json({ error: 'Fiyat kaydı doğrulanamadı.' }); return false; }
  if (!data || data.user_id !== istek.user.id) {
    yanit.status(404).json({ error: 'Fiyat kaydı bulunamadı.' }); return false;
  }
  if (duzenlenebilir && !['pending', 'needs_review'].includes(data.status)) {
    yanit.status(409).json({ error: 'İncelenmiş fiyat kaydına fotoğraf eklenemez.' }); return false;
  }
  return true;
}

yonlendirici.use(authenticate, requireRole('price_user', 'admin'));
yonlendirici.post('/:id/kanit/:tur', rateLimit({ windowMs: 15 * 60 * 1000, max: 20,
  standardHeaders: true, legacyHeaders: false }), dosyayiAl, asenkronRota(async (istek, yanit) => {
  const { id, tur } = istek.params;
  if (!KIMLIK.test(id) || !TURLER.has(tur)) return yanit.status(422).json({ error: 'Kayıt veya fotoğraf türü geçersiz.' });
  if (!await fiyatSahipliginiDogrula(istek, yanit, true)) return;
  const fotograf = await fotografiHazirla(istek.file);
  if (!fotograf) return yanit.status(422).json({ error: 'JPEG, PNG veya WebP biçiminde geçerli bir fotoğraf yükleyin.' });

  const { data: mevcut, error: mevcutHatasi } = await supabaseAdmin.from('fiyat_kanitlari')
    .select('sha256').eq('price_entry_id', id).eq('tur', tur).maybeSingle();
  if (mevcutHatasi) return yanit.status(503).json({ error: 'Fotoğraf geçişi 021 gerekli olabilir.' });
  if (mevcut) return yanit.status(mevcut.sha256 === fotograf.ozet ? 200 : 409).json(
    mevcut.sha256 === fotograf.ozet ? { tur, repeated: true } : { error: 'Bu tür için farklı bir fotoğraf zaten yüklü.' });

  const yol = `${istek.user.id}/${id}/${tur}/${fotograf.ozet}.webp`;
  const kova = supabaseAdmin.storage.from(KOVA);
  const { error: yuklemeHatasi } = await kova.upload(yol, fotograf.veri, {
    contentType: 'image/webp', upsert: false,
  });
  if (yuklemeHatasi) return yanit.status(503).json({ error: 'Fotoğraf özel depoya yüklenemedi.' });

  const { data, error } = await supabaseAdmin.rpc('fiyat_kanitini_kaydet_v1', {
    p_kullanici_id: istek.user.id, p_fiyat_id: id, p_tur: tur,
    p_yol: yol, p_sha256: fotograf.ozet, p_boyut: fotograf.veri.length,
  });
  if (error) {
    await kova.remove([yol]).catch(() => {});
    if (error.message?.includes('EVIDENCE_EXISTS')) return yanit.status(409).json({ error: 'Bu tür fotoğraf zaten yüklü.' });
    if (error.message?.includes('ENTRY_NOT_REVIEWABLE')) return yanit.status(409).json({ error: 'Kayıt artık inceleme aşamasında değil.' });
    if (error.message?.includes('ENTRY_NOT_FOUND')) return yanit.status(404).json({ error: 'Fiyat kaydı bulunamadı.' });
    return yanit.status(503).json({ error: 'Fotoğraf kaydedilemedi. Veritabanı geçişi 021 gerekli olabilir.' });
  }
  return yanit.status(201).json({ tur, repeated: Boolean(data?.repeated) });
}));

yonlendirici.get('/:id/kanitlar', asenkronRota(async (istek, yanit) => {
  yanit.set('Cache-Control', 'private, no-store');
  if (!KIMLIK.test(istek.params.id)) return yanit.status(422).json({ error: 'Kayıt kimliği geçersiz.' });
  if (!await fiyatSahipliginiDogrula(istek, yanit)) return;
  const { data, error } = await supabaseAdmin.from('fiyat_kanitlari')
    .select('tur,storage_path,byte_size,created_at').eq('price_entry_id', istek.params.id);
  if (error) return yanit.status(503).json({ error: 'Fotoğraflar alınamadı.' });
  const kayitlar = [];
  for (const kayit of data || []) {
    const { data: imza, error: imzaHatasi } = await supabaseAdmin.storage.from(KOVA)
      .createSignedUrl(kayit.storage_path, 300);
    if (imzaHatasi) return yanit.status(503).json({ error: 'Fotoğraflar açılamadı.' });
    kayitlar.push({ tur: kayit.tur, byte_size: kayit.byte_size,
      created_at: kayit.created_at, url: imza.signedUrl });
  }
  return yanit.json({ data: kayitlar });
}));

module.exports = yonlendirici;
module.exports.fotografiHazirla = fotografiHazirla;
