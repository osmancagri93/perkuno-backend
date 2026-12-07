const yonlendirici = require('express').Router();
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { supabaseAdmin } = require('../config/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { asenkronRota } = require('../middleware/asenkron-rota');
const { fotografiHazirla } = require('../utils/fotograf-isleme');

const KOVA = 'perkuno-fiyat-kanitlari';
const KIMLIK = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dosyaAl = multer({ storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024, files: 1 } }).single('foto');

function basvuruBilgileriniHazirla(girdi) {
  const alanlar = ['istek_id', 'barkod', 'ad', 'marka', 'birim', 'kategori_id'];
  if (!girdi || typeof girdi !== 'object' || Array.isArray(girdi) ||
      Object.keys(girdi).some(alan => !alanlar.includes(alan)) ||
      !KIMLIK.test(girdi.istek_id || '') || typeof girdi.ad !== 'string') return null;
  const ad = girdi.ad.trim();
  const metin = (deger, sinir) => deger === undefined || deger === null || deger === ''
    ? null : typeof deger === 'string' && deger.trim().length <= sinir ? deger.trim() : undefined;
  const barkod = metin(girdi.barkod, 14);
  const marka = metin(girdi.marka, 100);
  const birim = metin(girdi.birim, 50);
  const kategori = girdi.kategori_id === undefined || girdi.kategori_id === null ||
    girdi.kategori_id === '' ? null : Number(girdi.kategori_id);
  if (ad.length < 2 || ad.length > 255 || barkod === undefined ||
      (barkod && !/^[0-9]{8,14}$/.test(barkod)) ||
      marka === undefined || !birim ||
      kategori === null || !Number.isSafeInteger(kategori) || kategori < 1) return null;
  return { p_istek_id: girdi.istek_id, p_barkod: barkod, p_ad: ad,
    p_marka: marka, p_birim: birim, p_kategori_id: kategori };
}

function dosyayiAl(istek, yanit, devam) {
  dosyaAl(istek, yanit, hata => {
    if (!hata) return devam();
    return yanit.status(hata.code === 'LIMIT_FILE_SIZE' ? 413 : 422)
      .json({ error: hata.code === 'LIMIT_FILE_SIZE'
        ? 'Fotoğraf 6 MB sınırını aşıyor.' : 'Fotoğraf yüklenemedi.' });
  });
}

async function kendiBasvurusunuBul(istek, yanit) {
  const { data, error } = await supabaseAdmin.from('urun_basvurulari')
    .select('id,durum').eq('id', istek.params.id)
    .eq('kullanici_id', istek.user.id).maybeSingle();
  if (error) { yanit.status(503).json({ error: 'Ürün başvurusu alınamadı. Geçiş 022 gerekli olabilir.' }); return null; }
  if (!data) { yanit.status(404).json({ error: 'Ürün başvurusu bulunamadı.' }); return null; }
  return data;
}

yonlendirici.use(authenticate, requireRole('price_user', 'admin'));

yonlendirici.post('/', rateLimit({ windowMs: 60 * 60 * 1000, max: 15,
  standardHeaders: true, legacyHeaders: false }), asenkronRota(async (istek, yanit) => {
  const bilgiler = basvuruBilgileriniHazirla(istek.body);
  if (!bilgiler) return yanit.status(422).json({ error: 'Ürün başvurusu bilgileri geçersiz.' });
  const { data, error } = await supabaseAdmin.rpc('urun_basvurusu_olustur_v1',
    { p_kullanici_id: istek.user.id, ...bilgiler });
  if (error) {
    const mesaj = String(error.message || '');
    if (mesaj.includes('BARCODE_EXISTS')) return yanit.status(409).json({ error: 'Barkod katalogda zaten var. Katalog ürününü seçin.' });
    if (mesaj.includes('REQUEST_CONFLICT')) return yanit.status(409).json({ error: 'Bu başvuru anahtarı farklı bilgilerle kullanılmış.' });
    if (mesaj.includes('CATEGORY_NOT_FOUND')) return yanit.status(422).json({ error: 'Kategori bulunamadı.' });
    if (mesaj.includes('INVALID_SUBMISSION')) return yanit.status(422).json({ error: 'Ürün bilgileri geçersiz.' });
    return yanit.status(503).json({ error: 'Ürün başvurusu oluşturulamadı. Geçiş 022 gerekli olabilir.' });
  }
  return yanit.status(data.repeated ? 200 : 201).json(data);
}));

yonlendirici.get('/', asenkronRota(async (istek, yanit) => {
  const sayfa = Number(istek.query.sayfa || 1);
  if (!Number.isSafeInteger(sayfa) || sayfa < 1 || sayfa > 10000 ||
      Object.keys(istek.query).some(alan => alan !== 'sayfa')) {
    return yanit.status(422).json({ error: 'Sayfa geçersiz.' });
  }
  const { data, count, error } = await supabaseAdmin.from('urun_basvurulari')
    .select('id,barkod,ad,marka,birim,kategori_id,durum,urun_id,inceleme_notu,olusturulma_zamani,incelenme_zamani',
      { count: 'exact' }).eq('kullanici_id', istek.user.id)
    .order('olusturulma_zamani', { ascending: false })
    .range((sayfa - 1) * 20, sayfa * 20 - 1);
  if (error) return yanit.status(503).json({ error: 'Ürün başvuruları alınamadı. Geçiş 022 gerekli olabilir.' });
  return yanit.json({ data: data || [], total: count || 0, sayfa, sinir: 20 });
}));

yonlendirici.post('/:id/fotograf', rateLimit({ windowMs: 15 * 60 * 1000, max: 15,
  standardHeaders: true, legacyHeaders: false }), dosyayiAl,
asenkronRota(async (istek, yanit) => {
  if (!KIMLIK.test(istek.params.id)) return yanit.status(422).json({ error: 'Başvuru kimliği geçersiz.' });
  const basvuru = await kendiBasvurusunuBul(istek, yanit);
  if (!basvuru) return;
  if (basvuru.durum !== 'incelemede') return yanit.status(409).json({ error: 'İncelenmiş başvuruya fotoğraf eklenemez.' });
  const fotograf = await fotografiHazirla(istek.file);
  if (!fotograf) return yanit.status(422).json({ error: 'Geçerli JPEG, PNG veya WebP fotoğrafı yükleyin.' });
  const { data: mevcut, error: mevcutHatasi } = await supabaseAdmin.from('urun_basvuru_fotograflari')
    .select('sha256').eq('basvuru_id', basvuru.id).maybeSingle();
  if (mevcutHatasi) return yanit.status(503).json({ error: 'Fotoğraf durumu alınamadı. Geçiş 022 gerekli olabilir.' });
  if (mevcut) return yanit.status(mevcut.sha256 === fotograf.ozet ? 200 : 409).json(
    mevcut.sha256 === fotograf.ozet ? { repeated: true } : { error: 'Bu başvuruya farklı fotoğraf zaten yüklenmiş.' });
  const yol = istek.user.id + '/basvuru/' + basvuru.id + '/' + fotograf.ozet + '.webp';
  const kova = supabaseAdmin.storage.from(KOVA);
  const { error: yuklemeHatasi } = await kova.upload(yol, fotograf.veri,
    { contentType: 'image/webp', upsert: false });
  if (yuklemeHatasi) return yanit.status(503).json({ error: 'Fotoğraf özel depoya yüklenemedi.' });
  const { data, error } = await supabaseAdmin.rpc('urun_basvuru_fotografini_kaydet_v1', {
    p_kullanici_id: istek.user.id, p_basvuru_id: basvuru.id,
    p_yol: yol, p_sha256: fotograf.ozet, p_boyut: fotograf.veri.length,
  });
  if (error) {
    await kova.remove([yol]).catch(() => {});
    const mesaj = String(error.message || '');
    if (mesaj.includes('PHOTO_EXISTS') || mesaj.includes('SUBMISSION_NOT_REVIEWABLE'))
      return yanit.status(409).json({ error: 'Başvuru artık fotoğraf eklemeye uygun değil.' });
    return yanit.status(503).json({ error: 'Fotoğraf kaydedilemedi. Geçiş 022 gerekli olabilir.' });
  }
  return yanit.status(data.repeated ? 200 : 201).json({ repeated: Boolean(data.repeated) });
}));

yonlendirici.get('/:id/fotograf', asenkronRota(async (istek, yanit) => {
  yanit.set('Cache-Control', 'private, no-store');
  if (!KIMLIK.test(istek.params.id)) return yanit.status(422).json({ error: 'Başvuru kimliği geçersiz.' });
  const basvuru = await kendiBasvurusunuBul(istek, yanit);
  if (!basvuru) return;
  const { data, error } = await supabaseAdmin.from('urun_basvuru_fotograflari')
    .select('storage_path').eq('basvuru_id', basvuru.id).maybeSingle();
  if (error) return yanit.status(503).json({ error: 'Fotoğraf alınamadı.' });
  if (!data) return yanit.status(404).json({ error: 'Fotoğraf bulunamadı.' });
  const { data: imza, error: imzaHatasi } = await supabaseAdmin.storage.from(KOVA)
    .createSignedUrl(data.storage_path, 300);
  if (imzaHatasi) return yanit.status(503).json({ error: 'Fotoğraf açılamadı.' });
  return yanit.json({ url: imza.signedUrl });
}));

module.exports = yonlendirici;
module.exports.basvuruBilgileriniHazirla = basvuruBilgileriniHazirla;
