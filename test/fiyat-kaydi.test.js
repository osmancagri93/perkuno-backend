const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabaseAdmin } = require('../src/config/supabase');
const { uygulamaOlustur } = require('../src/uygulama');

test('Fiyat kaydı tek RPC kullanır, tekrar denemede ikinci kayıt oluşturmaz', async t => {
  const kullaniciId = randomUUID();
  const magazaId = randomUUID();
  const istekId = randomUUID();
  const kayitId = randomUUID();
  const cagrilar = [];
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({ data: { user: { id: kullaniciId } } }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    assert.ok(['user_roles', 'stores', 'regions'].includes(tablo), `Beklenmeyen tablo: ${tablo}`);
    const sonuc = tablo === 'user_roles'
      ? { data: [{ roles: { role_name: 'price_user' } }], error: null }
      : { data: { id: tablo === 'stores' ? magazaId : 1 }, error: null };
    const sorgu = {
      select: () => sorgu, eq: () => sorgu,
      maybeSingle: async () => sonuc,
      then: (cozum, hata) => Promise.resolve(sonuc).then(cozum, hata),
    };
    return sorgu;
  });
  t.mock.method(supabaseAdmin, 'rpc', async (ad, parametreler) => {
    cagrilar.push({ ad, parametreler });
    return { data: { id: kayitId, status: 'pending', repeated: cagrilar.length > 1 }, error: null };
  });

  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    const adres = `http://127.0.0.1:${sunucu.address().port}`;
    const gonder = () => fetch(`${adres}/api/prices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
      body: JSON.stringify({ request_id: istekId, fiyat: 12.5, store_id: magazaId,
        region_id: 1, urun_adi_serbest: 'Deneme ürün' }),
    });
    const ilk = await gonder();
    const tekrar = await gonder();
    assert.equal(ilk.status, 201);
    assert.equal(tekrar.status, 200);
    assert.equal((await ilk.json()).id, kayitId);
    assert.equal((await tekrar.json()).repeated, true);
    assert.deepEqual(cagrilar.map(cagri => cagri.ad), [
      'fiyat_kaydi_olustur_v1', 'fiyat_kaydi_olustur_v1',
    ]);
    assert.equal(cagrilar[0].parametreler.p_user_id, kullaniciId);
    assert.equal(cagrilar[0].parametreler.p_request_id, istekId);
  } finally {
    await new Promise((cozum, hata) => sunucu.close(sorun => sorun ? hata(sorun) : cozum()));
  }
});

test('Atomik kayıt yordamı eksikken doğrudan tablo yazımına dönülmez', async t => {
  const kullaniciId = randomUUID();
  const magazaId = randomUUID();
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({ data: { user: { id: kullaniciId } } }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    assert.ok(['user_roles', 'stores', 'regions'].includes(tablo), `Beklenmeyen tablo: ${tablo}`);
    const sonuc = tablo === 'user_roles'
      ? { data: [{ roles: { role_name: 'price_user' } }], error: null }
      : { data: { id: 1 }, error: null };
    const sorgu = { select: () => sorgu, eq: () => sorgu,
      maybeSingle: async () => sonuc,
      then: (cozum, hata) => Promise.resolve(sonuc).then(cozum, hata) };
    return sorgu;
  });
  t.mock.method(supabaseAdmin, 'rpc', async () => ({
    data: null, error: { code: 'PGRST202', message: 'Function not found' },
  }));

  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    const adres = `http://127.0.0.1:${sunucu.address().port}`;
    const yanit = await fetch(`${adres}/api/prices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
      body: JSON.stringify({ request_id: randomUUID(), fiyat: 12.5,
        store_id: magazaId, region_id: 1, urun_adi_serbest: 'Deneme ürün' }),
    });
    assert.equal(yanit.status, 503);
  } finally {
    await new Promise((cozum, hata) => sunucu.close(sorun => sorun ? hata(sorun) : cozum()));
  }
});
