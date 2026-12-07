// Auth route'ları - kayıt, giriş, profil
const router   = require('express').Router();
const { body, validationResult } = require('express-validator');
const { supabase, supabaseAdmin, createAuthClient = () => supabase } = require('../config/supabase');
const { authenticate } = require('../middleware/auth');
const { asenkronRota } = require('../middleware/asenkron-rota');
const { yasalOnayAyarlari, tumBelgelerIsaretliMi, kullaniciOnayDurumu,
  onaylariKaydet } = require('../domain/legal-consent');

router.get('/consent-config', (_req, res) => {
  const ayarlar = yasalOnayAyarlari();
  res.json({ enabled: ayarlar.enabled, configured: ayarlar.configured,
    consent_version: ayarlar.consent_version });
});

router.get('/consent-status', authenticate, asenkronRota(async (req, res) => {
  try {
    const durum = await kullaniciOnayDurumu(supabaseAdmin, req.user);
    res.json(durum);
  } catch (hata) {
    console.error('[perkuno-onay-durumu]', hata);
    res.status(503).json({ error: 'Yasal belge onay durumu alınamadı.' });
  }
}));

router.post('/consent', authenticate, asenkronRota(async (req, res) => {
  const ayarlar = yasalOnayAyarlari();
  if (!ayarlar.enabled) return res.status(409).json({ error: 'Yasal belge onay akışı etkin değil.' });
  if (!ayarlar.configured) return res.status(503).json({ error: 'Yasal belge ayarları eksik.' });
  if (!tumBelgelerIsaretliMi(req.body.consent)) {
    return res.status(422).json({ error: 'Üç yasal belge adımı tamamlanmalı.' });
  }
  try {
    const kaynak = req.user.app_metadata?.provider === 'google'
      ? 'oauth_first_login' : 'authenticated_login';
    const durum = await onaylariKaydet(supabaseAdmin, req.user.id,
      ayarlar, kaynak);
    res.status(201).json({ consent_version: ayarlar.consent_version,
      accepted_at: durum.accepted_at });
  } catch (hata) {
    console.error('[perkuno-onay-kayit]', hata);
    res.status(503).json({ error: 'Yasal belge onayı kaydedilemedi.' });
  }
}));

// ── Kayıt ────────────────────────────────────────────────────
router.post('/register',
  [
    body('email').isEmail().normalizeEmail(),
    body('password').isLength({ min: 8 }).withMessage('Şifre en az 8 karakter olmalı.'),
    body('ad').trim().notEmpty(),
    body('soyad').trim().notEmpty(),
    body('panel').isIn(['price', 'store']),
    body('store_name').if(body('panel').equals('store')).trim().isLength({ min: 2, max: 200 }),
    body('sektor').optional().trim().isLength({ max: 100 }),
    body('telefon').optional().trim().isLength({ max: 20 }),
    body('sehir').optional().trim().isLength({ max: 100 }),
  ],
  asenkronRota(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ error: 'Doğrulama hatası.', details: errors.array() });
    }

    const yasalAyarlar = yasalOnayAyarlari();
    if (!yasalAyarlar.configured) {
      return res.status(503).json({ error: 'Yasal belge ayarları eksik.' });
    }
    if (yasalAyarlar.enabled) {
      if (!tumBelgelerIsaretliMi(req.body.consent)) {
        return res.status(422).json({ error: 'Üç yasal belge adımı tamamlanmalı.' });
      }
      const { error: tabloHatasi } = await supabaseAdmin
        .from('perkuno_legal_acceptances').select('id').limit(1);
      if (tabloHatasi) {
        return res.status(503).json({ error: 'Yasal belge kaydı henüz hazır değil.' });
      }
    }

    const { email, password, ad, soyad, telefon, sehir, panel, store_name, sektor } = req.body;

    // Supabase Auth ile kullanıcı oluştur
    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

    if (authError) {
      if (authError.message.includes('already registered')) {
        return res.status(409).json({ error: 'Bu e-posta adresi zaten kayıtlı.' });
      }
      return res.status(400).json({ error: authError.message });
    }

    const userId = authData.user.id;

    if (yasalAyarlar.enabled) {
      try {
        await onaylariKaydet(supabaseAdmin, userId,
          yasalAyarlar, 'registration');
      } catch (hata) {
        console.error('[perkuno-kayit-onayi]', hata);
        await supabaseAdmin.auth.admin.deleteUser(userId);
        return res.status(503).json({ error: 'Yasal belge onayı kaydedilemedi.' });
      }
    }

    // profiles tablosuna ekle
    const { error: profileError } = await supabaseAdmin
      .from('profiles')
      .insert({ id: userId, ad, soyad, telefon, sehir });

    if (profileError) {
      // Auth kaydı yapıldıysa fakat profil kaydı başarısız - geri al
      await supabaseAdmin.auth.admin.deleteUser(userId);
      return res.status(500).json({ error: 'Profil oluşturulamadı.' });
    }

    const roleNames = ['price_user'];

    const { data: roles, error: rolOkumaHatasi } = await supabaseAdmin
      .from('roles')
      .select('id, role_name')
      .in('role_name', roleNames);

    if (rolOkumaHatasi || roles?.length !== 1) {
      await supabaseAdmin.auth.admin.deleteUser(userId);
      return res.status(503).json({ error: 'Panel rolü veritabanında hazır değil.' });
    }
    const { error: rolYazmaHatasi } = await supabaseAdmin.from('user_roles').insert({
      user_id: userId, role_id: roles[0].id,
    });
    if (rolYazmaHatasi) {
      await supabaseAdmin.auth.admin.deleteUser(userId);
      return res.status(500).json({ error: 'Panel yetkisi oluşturulamadı.' });
    }

    // Yeni mağaza önce başvurudur; sahip rolü yalnız yönetici onayında verilir.
    if (panel === 'store') {
      const { error: magazaHatasi } = await supabaseAdmin.rpc('magaza_basvurusu_olustur_v1', {
        p_user_id: userId,
        p_store_name: store_name,
        p_sector: sektor || null,
        p_city: sehir || null,
        p_phone: telefon || null,
        p_email: email,
      });
      if (magazaHatasi) {
        await supabaseAdmin.auth.admin.deleteUser(userId);
        return res.status(magazaHatasi.code === 'PGRST202' ? 503 : 500)
          .json({ error: 'Mağaza başvurusu oluşturulamadı.' });
      }
    }

    res.status(201).json({ message: panel === 'store' ? 'Mağaza başvurusu incelemeye alındı.' : 'Kayıt başarılı.', userId });
  })
);

router.post('/magaza-basvurusu', authenticate, [
  body('store_name').trim().isLength({ min: 2, max: 200 }),
  body('sektor').optional().trim().isLength({ max: 100 }),
  body('sehir').optional().trim().isLength({ max: 100 }),
  body('telefon').optional().trim().isLength({ max: 20 }),
], asenkronRota(async (req, res) => {
  if (!validationResult(req).isEmpty()) {
    return res.status(422).json({ error: 'Mağaza bilgileri geçersiz.' });
  }
  const { data, error } = await supabaseAdmin.rpc('magaza_basvurusu_olustur_v1', {
    p_user_id: req.user.id,
    p_store_name: req.body.store_name,
    p_sector: req.body.sektor || null,
    p_city: req.body.sehir || null,
    p_phone: req.body.telefon || null,
    p_email: req.user.email || null,
  });
  if (error) {
    if (error.code === 'PGRST202') return res.status(503).json({ error: 'Mağaza başvuru geçişi kurulu değil.' });
    if (String(error.message).includes('STORE_APPLICATION_EXISTS')) {
      return res.status(409).json({ error: 'Bu hesaba bağlı bir mağaza başvurusu zaten var.' });
    }
    if (error.code === '42501') return res.status(403).json({ error: 'Aktif kullanıcı profili gerekli.' });
    if (error.code === '22023') return res.status(422).json({ error: 'Mağaza bilgileri geçersiz.' });
    console.error('[magaza_basvurusu_olustur_v1]', error);
    return res.status(500).json({ error: 'Mağaza başvurusu oluşturulamadı.' });
  }
  res.status(201).json(data);
}));

// ── Giriş ────────────────────────────────────────────────────
router.post('/fiyat-erisimini-ac', authenticate, asenkronRota(async (req, res) => {
  const { data: profil, error: profilHatasi } = await supabaseAdmin
    .from('profiles').select('id, aktif_mi').eq('id', req.user.id).single();
  if (profilHatasi || !profil || profil.aktif_mi === false) {
    return res.status(403).json({ error: 'Aktif kullanıcı profili bulunamadı.' });
  }
  const { data: rol, error: rolHatasi } = await supabaseAdmin
    .from('roles').select('id').eq('role_name', 'price_user').single();
  if (rolHatasi || !rol) {
    return res.status(503).json({ error: 'Fiyat rolü veritabanında hazır değil.' });
  }
  const { error: kayitHatasi } = await supabaseAdmin.from('user_roles').upsert(
    { user_id: req.user.id, role_id: rol.id },
    { onConflict: 'user_id,role_id', ignoreDuplicates: true },
  );
  if (kayitHatasi) {
    return res.status(500).json({ error: 'Fiyat erişimi açılamadı.' });
  }
  const { data: roller, error: rollerHatasi } = await supabaseAdmin
    .from('user_roles').select('roles(role_name)').eq('user_id', req.user.id);
  if (rollerHatasi) {
    return res.status(500).json({ error: 'Güncel roller alınamadı.' });
  }
  res.json({ roles: (roller || []).map(kayit => kayit.roles?.role_name).filter(Boolean) });
}));

router.post('/login',
  [
    body('email').isEmail().normalizeEmail(),
    body('password').notEmpty(),
  ],
  asenkronRota(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ error: 'Doğrulama hatası.', details: errors.array() });
    }

    const { email, password } = req.body;

    const { data, error } = await createAuthClient().auth.signInWithPassword({ email, password });

    if (error) {
      // Hata mesajını genel tut - kullanıcı numaralandırmasını önle
      return res.status(401).json({ error: 'E-posta veya şifre hatalı.' });
    }

    // Kullanıcının rollerini getir
    const { data: roleData, error: rolHatasi } = await supabaseAdmin
      .from('user_roles')
      .select('roles(role_name)')
      .eq('user_id', data.user.id);
    if (rolHatasi) return res.status(503).json({ error: 'Rol bilgileri alınamadı.' });

    const roles = roleData?.map(r => r.roles?.role_name).filter(Boolean) || [];

    res.json({
      accessToken:  data.session.access_token,
      refreshToken: data.session.refresh_token,
      user: {
        id:    data.user.id,
        email: data.user.email,
        roles,
      },
    });
  })
);

// ── Token yenile ─────────────────────────────────────────────
router.post('/refresh', asenkronRota(async (req, res) => {
  const { refreshToken } = req.body;
  if (!refreshToken) {
    return res.status(400).json({ error: 'refreshToken gerekli.' });
  }

  const { data, error } = await createAuthClient().auth.refreshSession({ refresh_token: refreshToken });
  if (error) {
    return res.status(401).json({ error: 'Token yenilenemedi.' });
  }

  res.json({
    accessToken:  data.session.access_token,
    refreshToken: data.session.refresh_token,
  });
}));

// ── Çıkış ────────────────────────────────────────────────────
router.post('/logout', authenticate, asenkronRota(async (req, res) => {
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1];
  const { error } = await supabaseAdmin.auth.admin.signOut(token, 'local');
  if (error) return res.status(503).json({ error: 'Oturum sunucuda kapatılamadı.' });
  res.json({ message: 'Çıkış yapıldı.' });
}));

// ── Profil getir ─────────────────────────────────────────────
router.get('/me', authenticate, asenkronRota(async (req, res) => {
  let { data, error } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', req.user.id)
    .single();
  if (!data && error?.code === 'PGRST116') {
    const meta = req.user.user_metadata || {};
    const tamAd = String(meta.full_name || meta.name || '').trim().split(/\s+/).filter(Boolean);
    const ad = String(meta.given_name || tamAd[0] || req.user.email?.split('@')[0] || 'Kullanıcı').slice(0, 100);
    const soyad = String(meta.family_name || tamAd.slice(1).join(' ') || '').slice(0, 100);
    const olusturma = await supabaseAdmin.from('profiles')
      .insert({ id: req.user.id, ad, soyad,
        profile_photo_url: meta.avatar_url || meta.picture || null })
      .select('*').single();
    if (!olusturma.error) { data = olusturma.data; error = null; }
    else if (olusturma.error.code === '23505') {
      ({ data, error } = await supabaseAdmin.from('profiles')
        .select('*').eq('id', req.user.id).single());
    } else error = olusturma.error;
  }
  if (error || !data) return res.status(503).json({ error: 'Profil bilgileri alınamadı.' });

  const { data: roleData, error: rolHatasi } = await supabaseAdmin
    .from('user_roles')
    .select('roles(role_name)')
    .eq('user_id', req.user.id);
  if (rolHatasi) return res.status(503).json({ error: 'Rol bilgileri alınamadı.' });

  const roles = roleData?.map(r => r.roles?.role_name).filter(Boolean) || [];

  const { data: magazaBasvurusu, error: magazaHatasi } = await supabaseAdmin
    .from('stores').select('id,store_name,status').eq('owner_user_id', req.user.id)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (magazaHatasi) return res.status(503).json({ error: 'Mağaza başvurusu alınamadı.' });
  const kimlikAdi = req.user.user_metadata || {};
  const adParcalari = String(kimlikAdi.full_name || kimlikAdi.name || '').trim().split(/\s+/).filter(Boolean);
  res.json({ ...data,
    ad: data.ad || kimlikAdi.given_name || adParcalari[0] || req.user.email?.split('@')[0] || 'Kullanıcı',
    soyad: data.soyad || kimlikAdi.family_name || adParcalari.slice(1).join(' '),
    profile_photo_url: data.profile_photo_url || kimlikAdi.avatar_url || kimlikAdi.picture || null,
    email: req.user.email || null,
    roles, magaza_basvurusu: magazaBasvurusu || null });
}));

// ── Profil güncelle ──────────────────────────────────────────
router.patch('/me', authenticate,
  [
    body('ad').optional().trim().notEmpty(),
    body('soyad').optional().trim().notEmpty(),
    body('telefon').optional().trim(),
    body('sehir').optional().trim(),
    body('dogum_tarihi').optional().isDate(),
    body('cinsiyet').optional().isIn(['erkek', 'kadın', 'belirtmek istemiyorum']),
    body('medeni_durum').optional().isIn(['bekar', 'evli', 'dul', 'ayrılmış']),
    body('cocuk_sayisi').optional().isInt({ min: 0, max: 20 }),
    body('egitim_durumu').optional().trim(),
    body('meslek').optional().trim(),
  ],
  asenkronRota(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ error: 'Doğrulama hatası.', details: errors.array() });
    }

    const allowed = ['ad','soyad','telefon','sehir','dogum_tarihi',
                     'cinsiyet','medeni_durum','cocuk_sayisi','egitim_durumu','meslek','preferences'];
    const updates = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) updates[k] = req.body[k]; });

    const { data, error } = await supabaseAdmin
      .from('profiles')
      .update(updates)
      .eq('id', req.user.id)
      .select()
      .single();

    if (error) return res.status(500).json({ error: 'Profil güncellenemedi.' });
    res.json(data);
  })
);

// ── Şifre sıfırlama isteği ───────────────────────────────────
router.post('/forgot-password',
  [body('email').isEmail().normalizeEmail()],
  asenkronRota(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ error: 'Geçerli bir e-posta adresi girin.' });
    }

    const izinliKokenler = (process.env.ALLOWED_ORIGINS || '')
      .split(',').map(koken => koken.trim()).filter(Boolean);
    const istekKokeni = req.headers.origin;
    const yerelMi = process.env.NODE_ENV === 'development';
    const yerelKoken = yerelMi && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(istekKokeni || '');
    const koken = izinliKokenler.includes(istekKokeni) ? istekKokeni
      : yerelKoken ? `${new URL(istekKokeni).protocol}//${new URL(istekKokeni).hostname}:3001`
        : izinliKokenler[0] || (yerelMi ? 'http://127.0.0.1:3001' : null);
    if (!koken) {
      return res.status(503).json({ error: 'Şifre kurtarma adresi yapılandırılmamış.' });
    }

    const { error } = await supabase.auth.resetPasswordForEmail(req.body.email, {
      redirectTo: `${koken.replace(/\/$/, '')}/reset-password.html`,
    });
    if (error) {
      console.error('[fiyat-sifre-kurtarma]', error);
      return res.status(error.status === 429 ? 429 : 502).json({
        error: 'Şifre sıfırlama e-postası gönderilemedi. Lütfen daha sonra tekrar deneyin.',
      });
    }

    res.json({ message: 'Şifre sıfırlama bağlantısı e-posta adresinize gönderildi.' });
  })
);

module.exports = router;
