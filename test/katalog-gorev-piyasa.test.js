const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabaseAdmin } = require('../src/config/supabase');
const { uygulamaOlustur } = require('../src/uygulama');

async function sunucuylaCalistir(islem) {
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    return await islem(`http://127.0.0.1:${sunucu.address().port}`);
  } finally {
    await new Promise((cozum, hata) => sunucu.close(sorun => sorun ? hata(sorun) : cozum()));
  }
}

function sorguOlustur(sonuc, islemler, tablo) {
  const islem = { tablo, filtreler: {} }; islemler.push(islem);
  const sorgu = {
    select: () => sorgu,
    eq: (alan, deger) => { islem.filtreler[alan] = deger; return sorgu; },
    in: () => sorgu, order: () => sorgu, limit: () => sorgu,
    maybeSingle: async () => sonuc,
    then: (cozum, hata) => Promise.resolve(sonuc).then(cozum, hata),
  };
  return sorgu;
}

test('Görev ödülü yalnız atomik yordamdan alınır; eksik geçişte tabloya yazılmaz', async t => {
  const kullaniciId = randomUUID();
  const islemler = [];
  const cagrilar = [];
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({ data: { user: { id: kullaniciId } }, error: null }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    assert.equal(tablo, 'user_roles');
    return sorguOlustur({ data: [{ roles: { role_name: 'price_user' } }], error: null }, islemler, tablo);
  });
  t.mock.method(supabaseAdmin, 'rpc', async (ad, parametreler) => {
    cagrilar.push({ ad, parametreler });
    return { data: null, error: { code: 'PGRST202', message: 'Function not found' } };
  });
  await sunucuylaCalistir(async adres => {
    const yanit = await fetch(`${adres}/api/tasks/3/claim`, {
      method: 'POST', headers: { Authorization: 'Bearer deneme' },
    });
    assert.equal(yanit.status, 503);
    assert.equal((await yanit.json()).code, 'MIGRATION_REQUIRED');
  });
  assert.deepEqual(cagrilar, [{ ad: 'gorev_odulunu_al_v1',
    parametreler: { p_kullanici_id: kullaniciId, p_gorev_id: 3 } }]);
  assert.deepEqual(islemler.map(islem => islem.tablo), ['user_roles']);
});

test('Basic mağaza onaylı piyasa özetini görebilir, rakip verisi alamaz', async t => {
  const kullaniciId = randomUUID();
  const magazaId = randomUUID();
  const islemler = [];
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({ data: { user: { id: kullaniciId } }, error: null }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    let sonuc;
    if (tablo === 'user_roles') sonuc = { data: [{ roles: { role_name: 'store_owner' } }], error: null };
    else if (tablo === 'stores') sonuc = { data: { id: magazaId,
      subscription_plans: { features_json: { price_view: true, competitor_analysis: false } } }, error: null };
    else if (tablo === 'piyasa_ozeti_v1') sonuc = { data: [{ product_id: 8, region_id: 2,
      ortalama_fiyat: '24.00', magaza_sayisi: 2 }], error: null };
    else if (tablo === 'products') sonuc = { data: [{ id: 8, name: 'Süt' }], error: null };
    else throw new Error(`Beklenmeyen tablo: ${tablo}`);
    return sorguOlustur(sonuc, islemler, tablo);
  });
  await sunucuylaCalistir(async adres => {
    const basliklar = { Authorization: 'Bearer deneme' };
    const piyasa = await fetch(`${adres}/api/stores/me/market?region_id=2`, { headers: basliklar });
    assert.equal(piyasa.status, 200);
    assert.equal((await piyasa.json())[0].urun.name, 'Süt');
    const rakip = await fetch(`${adres}/api/stores/me/competitor-analysis?product_id=8&region_id=2`, { headers: basliklar });
    assert.equal(rakip.status, 403);
  });
  assert.equal(islemler.find(islem => islem.tablo === 'piyasa_ozeti_v1').filtreler.region_id, 2);
  assert.equal(islemler.some(islem => islem.tablo === 'magaza_urun_son_fiyatlari_v1'), false);
});
