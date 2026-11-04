const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabaseAdmin } = require('../src/config/supabase');
const { uygulamaOlustur } = require('../src/uygulama');

test('Yeni mağaza hesabı onay öncesi yalnız fiyat rolü ve bekleyen başvuru alır', async t => {
  const kullaniciId = randomUUID();
  const yazilanRoller = [];
  let istenenRoller;
  t.mock.method(supabaseAdmin.auth.admin, 'createUser', async () => ({
    data: { user: { id: kullaniciId } }, error: null,
  }));
  t.mock.method(supabaseAdmin.auth.admin, 'deleteUser', async () => {
    throw new Error('Başarılı kayıt geri alınmamalı.');
  });
  t.mock.method(supabaseAdmin, 'from', tablo => {
    const sorgu = {
      insert: async kayit => {
        if (tablo === 'user_roles') yazilanRoller.push(kayit);
        else assert.equal(tablo, 'profiles');
        return { error: null };
      },
      select: () => sorgu,
      in: async (_alan, roller) => {
        istenenRoller = roller;
        return { data: [{ id: 2, role_name: 'price_user' }], error: null };
      },
    };
    return sorgu;
  });
  t.mock.method(supabaseAdmin, 'rpc', async (ad, parametreler) => {
    assert.equal(ad, 'magaza_basvurusu_olustur_v1');
    assert.equal(parametreler.p_user_id, kullaniciId);
    return { data: { status: 'pending' }, error: null };
  });
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    const adres = `http://127.0.0.1:${sunucu.address().port}`;
    const yanit = await fetch(`${adres}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ornek@example.com', password: '12345678',
        ad: 'Deniz', soyad: 'Yılmaz', panel: 'store', store_name: 'Deneme Mağazası' }),
    });
    assert.equal(yanit.status, 201);
    assert.deepEqual(istenenRoller, ['price_user']);
    assert.deepEqual(yazilanRoller, [{ user_id: kullaniciId, role_id: 2 }]);
  } finally {
    await new Promise((cozum, hata) => sunucu.close(sorun => sorun ? hata(sorun) : cozum()));
  }
});

test('Mevcut hesap mağaza başvurusunu kendi kimliğiyle tek RPC üzerinden oluşturur', async t => {
  const kullaniciId = randomUUID();
  const magazaId = randomUUID();
  let gonderilen;
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({
    data: { user: { id: kullaniciId, email: 'ornek@example.com' } },
  }));
  t.mock.method(supabaseAdmin, 'from', () => {
    throw new Error('Başvuru sırasında doğrudan tablo yazılmamalı.');
  });
  t.mock.method(supabaseAdmin, 'rpc', async (ad, parametreler) => {
    assert.equal(ad, 'magaza_basvurusu_olustur_v1');
    gonderilen = parametreler;
    return { data: { id: magazaId, status: 'pending' }, error: null };
  });
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    const adres = `http://127.0.0.1:${sunucu.address().port}`;
    const yanit = await fetch(`${adres}/api/auth/magaza-basvurusu`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
      body: JSON.stringify({ store_name: 'Deneme Mağazası', sehir: 'Ankara',
        owner_user_id: randomUUID(), status: 'active' }),
    });
    assert.equal(yanit.status, 201);
    assert.equal((await yanit.json()).status, 'pending');
    assert.equal(gonderilen.p_user_id, kullaniciId);
    assert.equal(gonderilen.p_email, 'ornek@example.com');
    assert.equal(gonderilen.p_store_name, 'Deneme Mağazası');
  } finally {
    await new Promise((cozum, hata) => sunucu.close(sorun => sorun ? hata(sorun) : cozum()));
  }
});

test('Mağaza başvuru geçişi yoksa parçalı kayıt açılmaz', async t => {
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({
    data: { user: { id: randomUUID(), email: 'ornek@example.com' } },
  }));
  t.mock.method(supabaseAdmin, 'from', () => { throw new Error('Doğrudan tablo yazılmamalı.'); });
  t.mock.method(supabaseAdmin, 'rpc', async () => ({
    data: null, error: { code: 'PGRST202', message: 'Function not found' },
  }));
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    const adres = `http://127.0.0.1:${sunucu.address().port}`;
    const yanit = await fetch(`${adres}/api/auth/magaza-basvurusu`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
      body: JSON.stringify({ store_name: 'Deneme Mağazası' }),
    });
    assert.equal(yanit.status, 503);
  } finally {
    await new Promise((cozum, hata) => sunucu.close(sorun => sorun ? hata(sorun) : cozum()));
  }
});
