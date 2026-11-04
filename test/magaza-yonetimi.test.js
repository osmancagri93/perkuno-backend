const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabaseAdmin } = require('../src/config/supabase');
const { uygulamaOlustur } = require('../src/uygulama');

async function istekYap(yol, yontem, govde, yanitUret) {
  const kullaniciId = randomUUID();
  const magazaId = randomUUID();
  const islemler = [];
  const yedekGetUser = supabaseAdmin.auth.getUser;
  const yedekFrom = supabaseAdmin.from;
  supabaseAdmin.auth.getUser = async () => ({ data: { user: { id: kullaniciId } }, error: null });
  supabaseAdmin.from = tablo => {
    const islem = { tablo, filtreler: {}, deger: undefined, tur: 'read' };
    islemler.push(islem);
    const sorgu = {
      select: () => sorgu,
      eq: (alan, deger) => { islem.filtreler[alan] = deger; return sorgu; },
      update: deger => { islem.tur = 'update'; islem.deger = deger; return sorgu; },
      insert: deger => { islem.tur = 'insert'; islem.deger = deger; return sorgu; },
      order: () => sorgu,
      limit: () => sorgu,
      single: () => Promise.resolve(yanitUret(islem, { kullaniciId, magazaId })),
      maybeSingle: () => Promise.resolve(yanitUret(islem, { kullaniciId, magazaId })),
      then: (cozum, hata) => Promise.resolve(yanitUret(islem, { kullaniciId, magazaId })).then(cozum, hata),
    };
    return sorgu;
  };
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    const yanit = await fetch(`http://127.0.0.1:${sunucu.address().port}/api/stores${yol}`, {
      method: yontem,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer deneme' },
      body: govde === undefined ? undefined : JSON.stringify(govde),
    });
    return { yanit, islemler, kullaniciId, magazaId };
  } finally {
    await new Promise((cozum, hata) => sunucu.close(sorun => sorun ? hata(sorun) : cozum()));
    supabaseAdmin.auth.getUser = yedekGetUser;
    supabaseAdmin.from = yedekFrom;
  }
}

function temelYanit(islem, { magazaId }) {
  if (islem.tablo === 'user_roles') return { data: [{ roles: { role_name: 'store_owner' } }], error: null };
  if (islem.tablo === 'stores') return { data: { id: magazaId }, error: null };
  if (islem.tablo === 'products') return { data: { id: 12 }, error: null };
  if (islem.tablo === 'regions') return { data: { id: 3, sehir: 'Ankara', ilce: 'Çankaya' }, error: null };
  return { data: islem.deger || null, error: null };
}

test('Başka mağazanın ürün kaydı güncellenmez', async () => {
  const { yanit, islemler, magazaId } = await istekYap('/me/urunler/42', 'PATCH',
    { target_price: 35.5 }, (islem, baglam) => islem.tablo === 'store_product_watchlist'
      ? { data: null, error: null } : temelYanit(islem, baglam));
  assert.equal(yanit.status, 404);
  const yazma = islemler.find(islem => islem.tablo === 'store_product_watchlist');
  assert.equal(yazma.filtreler.store_id, magazaId);
  assert.equal(yazma.filtreler.id, 42);
});

test('Şube konumu seçilen bölgeden alınır ve mağaza kimliği istemciden kabul edilmez', async () => {
  const { yanit, islemler, magazaId } = await istekYap('/me/subeler', 'POST',
    { sube_adi: 'Merkez', region_id: 3, adres: 'Cadde 1', sehir: 'İzmir', store_id: randomUUID() }, temelYanit);
  assert.equal(yanit.status, 201);
  const yazma = islemler.find(islem => islem.tablo === 'store_branches');
  assert.deepEqual(yazma.deger, {
    store_id: magazaId, sube_adi: 'Merkez', region_id: 3,
    sehir: 'Ankara', ilce: 'Çankaya', adres: 'Cadde 1',
  });
});

test('Mağaza profili yalnız izin verilen alanlarla güncellenir', async () => {
  const reddedilen = await istekYap('/me', 'PATCH', { status: 'active' }, temelYanit);
  assert.equal(reddedilen.yanit.status, 422);
  assert.equal(reddedilen.islemler.some(islem => islem.tur === 'update'), false);
  const kabul = await istekYap('/me', 'PATCH', { store_name: 'Yeni Mağaza' }, temelYanit);
  assert.equal(kabul.yanit.status, 200);
  const yazma = kabul.islemler.find(islem => islem.tablo === 'stores' && islem.tur === 'update');
  assert.equal(yazma.filtreler.owner_user_id, kabul.kullaniciId);
  assert.equal(yazma.filtreler.id, kabul.magazaId);
});

test('Aynı ürün ikinci kez eklenirse çakışma döner', async () => {
  const { yanit } = await istekYap('/me/urunler', 'POST', { product_id: 12 },
    (islem, baglam) => islem.tablo === 'store_product_watchlist'
      ? { data: null, error: { code: '23505' } } : temelYanit(islem, baglam));
  assert.equal(yanit.status, 409);
});
