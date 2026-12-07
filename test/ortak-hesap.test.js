const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabaseAdmin } = require('../src/config/supabase');
const { uygulamaOlustur } = require('../src/uygulama');

test('Çıkış yalnız istekteki oturumu kapatır', async t => {
  const cagrilar = [];
  t.mock.method(supabaseAdmin.auth, 'getUser', async token => ({
    data: { user: { id: randomUUID() } }, error: null,
  }));
  t.mock.method(supabaseAdmin.auth.admin, 'signOut', async (token, scope) => {
    cagrilar.push({ token, scope });
    return { error: null };
  });
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    const adres = `http://127.0.0.1:${sunucu.address().port}`;
    const yanit = await fetch(`${adres}/api/auth/logout`, {
      method: 'POST', headers: { Authorization: 'Bearer kullanici-a-token' },
    });
    assert.equal(yanit.status, 200);
    assert.deepEqual(cagrilar, [{ token: 'kullanici-a-token', scope: 'local' }]);
  } finally {
    await new Promise(cozum => sunucu.close(cozum));
  }
});

test('Mevcut anket hesabı yeni Auth kullanıcısı açmadan fiyat rolü alır', async t => {
  const kullaniciId = randomUUID();
  const rolKayitlari = [];
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({ data: { user: { id: kullaniciId } } }));
  t.mock.method(supabaseAdmin.auth.admin, 'createUser', async () => {
    throw new Error('Mevcut hesap için yeni kullanıcı oluşturulmamalı.');
  });
  t.mock.method(supabaseAdmin, 'from', tablo => {
    assert.ok(['profiles', 'roles', 'user_roles'].includes(tablo));
    const sorgu = {
      select: () => sorgu, eq: () => sorgu,
      single: async () => tablo === 'profiles'
        ? { data: { id: kullaniciId, aktif_mi: true }, error: null }
        : { data: { id: 2 }, error: null },
      upsert: async (kayit, ayarlar) => {
        rolKayitlari.push({ kayit, ayarlar });
        return { error: null };
      },
      then: (cozum, hata) => Promise.resolve({
        data: [{ roles: { role_name: 'survey_user' } }, { roles: { role_name: 'price_user' } }],
        error: null,
      }).then(cozum, hata),
    };
    return sorgu;
  });

  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    const adres = `http://127.0.0.1:${sunucu.address().port}`;
    const yanit = await fetch(`${adres}/api/auth/fiyat-erisimini-ac`, {
      method: 'POST', headers: { Authorization: 'Bearer test' },
    });
    assert.equal(yanit.status, 200);
    assert.deepEqual((await yanit.json()).roles, ['survey_user', 'price_user']);
    assert.equal(rolKayitlari.length, 1);
    assert.equal(rolKayitlari[0].kayit.user_id, kullaniciId);
    assert.equal(rolKayitlari[0].ayarlar.onConflict, 'user_id,role_id');
  } finally {
    await new Promise((cozum, hata) => sunucu.close(sorun => sorun ? hata(sorun) : cozum()));
  }
});

test('Google hesabında profil yoksa Auth adından oluşturulur ve e-posta döner', async t => {
  const kullaniciId = randomUUID();
  const eklenenler = [];
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({ data: { user: {
    id: kullaniciId, email: 'ornek@example.com',
    user_metadata: { full_name: 'Ayşe Yılmaz', avatar_url: 'https://example.com/ayse.jpg' },
  } } }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    const sorgu = {
      select: () => sorgu, eq: () => sorgu, order: () => sorgu, limit: () => sorgu,
      insert: kayit => { eklenenler.push(kayit); return sorgu; },
      single: async () => tablo === 'profiles'
        ? (eklenenler.length
          ? { data: { ...eklenenler[0], telefon: null, sehir: null }, error: null }
          : { data: null, error: { code: 'PGRST116' } })
        : { data: null, error: null },
      maybeSingle: async () => ({ data: null, error: null }),
      then: (cozum, hata) => Promise.resolve({ data: [], error: null }).then(cozum, hata),
    };
    return sorgu;
  });
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    const yanit = await fetch(`http://127.0.0.1:${sunucu.address().port}/api/auth/me`, {
      headers: { Authorization: 'Bearer deneme' },
    });
    assert.equal(yanit.status, 200);
    const profil = await yanit.json();
    assert.equal(profil.ad, 'Ayşe');
    assert.equal(profil.soyad, 'Yılmaz');
    assert.equal(profil.email, 'ornek@example.com');
    assert.equal(profil.profile_photo_url, 'https://example.com/ayse.jpg');
    assert.equal(eklenenler[0].profile_photo_url, 'https://example.com/ayse.jpg');
    assert.equal(eklenenler.length, 1);
  } finally {
    await new Promise(cozum => sunucu.close(cozum));
  }
});

test('Mevcut profilde ad boşsa Auth bilgisi gösterilir ve profil yeniden açılmaz', async t => {
  const kullaniciId = randomUUID();
  let eklemeSayisi = 0;
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({ data: { user: {
    id: kullaniciId, email: 'ayse@example.com',
    user_metadata: { given_name: 'Ayşe', family_name: 'Yılmaz', picture: 'https://example.com/ayse.jpg' },
  } } }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    const sorgu = {
      select: () => sorgu, eq: () => sorgu, order: () => sorgu, limit: () => sorgu,
      insert: () => { eklemeSayisi++; return sorgu; },
      single: async () => ({ data: { id: kullaniciId, ad: '', soyad: '', telefon: '5551234567', sehir: 'Ankara' }, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (cozum, hata) => Promise.resolve({ data: [], error: null }).then(cozum, hata),
    };
    return sorgu;
  });
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    const yanit = await fetch(`http://127.0.0.1:${sunucu.address().port}/api/auth/me`, {
      headers: { Authorization: 'Bearer deneme' },
    });
    assert.equal(yanit.status, 200);
    const profil = await yanit.json();
    assert.equal(profil.ad, 'Ayşe');
    assert.equal(profil.soyad, 'Yılmaz');
    assert.equal(profil.telefon, '5551234567');
    assert.equal(profil.sehir, 'Ankara');
    assert.equal(profil.profile_photo_url, 'https://example.com/ayse.jpg');
    assert.equal(eklemeSayisi, 0);
  } finally {
    await new Promise(cozum => sunucu.close(cozum));
  }
});
