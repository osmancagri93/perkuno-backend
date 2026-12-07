const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabaseAdmin } = require('../src/config/supabase');
const { uygulamaOlustur } = require('../src/uygulama');

async function katalogIcinSunucuAc(t, yanitlar = {}) {
  const islemler = [];
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({
    data: { user: { id: 'kullanici-1' } }, error: null,
  }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    const islem = { tablo, filtreler: [], siralama: [] };
    islemler.push(islem);
    const sorgu = {
      select: (alanlar, secenekler) => { islem.secim = alanlar; islem.secimSecenekleri = secenekler; return sorgu; },
      eq: (alan, deger) => { islem.filtreler.push({ alan, deger }); return sorgu; },
      gte: (alan, deger) => { islem.filtreler.push({ alan, deger, islem: 'gte' }); return sorgu; },
      lte: (alan, deger) => { islem.filtreler.push({ alan, deger, islem: 'lte' }); return sorgu; },
      order: (alan, secenekler) => { islem.siralama.push({ alan, secenekler }); return sorgu; },
      limit: sinir => { islem.sinir = sinir; return sorgu; },
      then: (cozum, hata) => Promise.resolve(yanitlar[tablo] || { data: [], count: 0, error: null }).then(cozum, hata),
    };
    return sorgu;
  });
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  await new Promise(cozum => sunucu.once('listening', cozum));
  t.after(() => new Promise((cozum, hata) => sunucu.close(sorun => sorun ? hata(sorun) : cozum())));
  return {
    islemler,
    istek: yol => fetch(`http://127.0.0.1:${sunucu.address().port}/api/katalog/urunler${yol}`, {
      headers: { Authorization: 'Bearer deneme' },
    }),
  };
}

test('30 günlük geçmiş yalnız onaylı TRY gözlemlerinden mağaza ve gün başına son fiyatı toplar', async t => {
  const { istek, islemler } = await katalogIcinSunucuAc(t, {
    price_entries: { count: 4, error: null, data: [
      { id: 'd', store_id: 'magaza-1', entry_date: '2026-11-23', fiyat: '120.00', user_id: 'gizli' },
      { id: 'c', store_id: 'magaza-1', entry_date: '2026-11-22', fiyat: '100.00', user_id: 'gizli' },
      { id: 'b', store_id: 'magaza-2', entry_date: '2026-11-22', fiyat: '200.00', user_id: 'gizli' },
      { id: 'a', store_id: 'magaza-1', entry_date: '2026-11-22', fiyat: '90.00', user_id: 'gizli' },
    ] },
  });
  const yanit = await istek('/12/gecmis?region_id=4');
  assert.equal(yanit.status, 200);
  const sonuc = await yanit.json();
  assert.equal(sonuc.sinir_asildi, false);
  assert.deepEqual(sonuc.gunler, [
    { tarih: '2026-11-22', ortalama_fiyat: 150, magaza_sayisi: 2 },
    { tarih: '2026-11-23', ortalama_fiyat: 120, magaza_sayisi: 1 },
  ]);
  assert.equal(JSON.stringify(sonuc).includes('gizli'), false);
  const sorgu = islemler.find(islem => islem.tablo === 'price_entries');
  assert.equal(sorgu.secim, 'id,store_id,entry_date,created_at,fiyat');
  assert.deepEqual(sorgu.secimSecenekleri, { count: 'exact' });
  assert.equal(sorgu.sinir, 1001);
  for (const [alan, deger] of [['product_id', 12], ['region_id', 4], ['status', 'approved'], ['para_birimi', 'TRY']]) {
    assert.ok(sorgu.filtreler.some(filtre => filtre.alan === alan && filtre.deger === deger));
  }
  assert.ok(sorgu.filtreler.some(filtre => filtre.alan === 'entry_date' && filtre.islem === 'gte'));
  assert.ok(sorgu.filtreler.some(filtre => filtre.alan === 'entry_date' && filtre.islem === 'lte'));
});

test('1000 gözlemi aşan dönem eksik grafik yerine sınır bilgisini döndürür', async t => {
  const { istek } = await katalogIcinSunucuAc(t, {
    price_entries: { count: 1001, data: [{ store_id: 'm', entry_date: '2026-11-22', fiyat: 10 }], error: null },
  });
  const yanit = await istek('/12/gecmis?region_id=4');
  assert.equal(yanit.status, 200);
  const sonuc = await yanit.json();
  assert.equal(sonuc.sinir_asildi, true);
  assert.deepEqual(sonuc.gunler, []);
});

test('toplam sayı yokken 1000 kayıt sınırına ulaşılması grafiği güvenle gizler', async t => {
  const { istek } = await katalogIcinSunucuAc(t, {
    price_entries: { count: null, data: Array.from({ length: 1000 }, (_, sira) => ({
      id: sira + 1, store_id: 'magaza-1', entry_date: '2026-11-22', fiyat: 10,
    })), error: null },
  });
  const yanit = await istek('/12/gecmis?region_id=4');
  assert.equal(yanit.status, 200);
  const sonuc = await yanit.json();
  assert.equal(sonuc.sinir_asildi, true);
  assert.deepEqual(sonuc.gunler, []);
});

test('mağaza karşılaştırması yalnız seçili ürün ve bölgenin ilk 50 son fiyatını verir', async t => {
  const kayitlar = Array.from({ length: 51 }, (_, sira) => ({
    store_name: `Mağaza ${sira}`, bolge_adi: 'Kadıköy', fiyat: sira + 1, entry_date: '2026-11-22', user_id: 'gizli',
  }));
  const { istek, islemler } = await katalogIcinSunucuAc(t, {
    magaza_urun_son_fiyatlari_v1: { data: kayitlar, error: null },
  });
  const yanit = await istek('/12/magazalar?region_id=4');
  assert.equal(yanit.status, 200);
  const sonuc = await yanit.json();
  assert.equal(sonuc.data.length, 50);
  assert.equal(sonuc.daha_fazla, true);
  assert.equal(JSON.stringify(sonuc).includes('gizli'), false);
  const sorgu = islemler.find(islem => islem.tablo === 'magaza_urun_son_fiyatlari_v1');
  assert.equal(sorgu.secim, 'store_name,bolge_adi,fiyat,entry_date');
  assert.equal(sorgu.sinir, 51);
  assert.deepEqual(sorgu.filtreler.slice(0, 2), [
    { alan: 'product_id', deger: 12 },
    { alan: 'region_id', deger: 4 },
  ]);
  assert.equal(sorgu.filtreler.length, 4);
  assert.ok(sorgu.filtreler.some(filtre => filtre.alan === 'entry_date' && filtre.islem === 'gte'));
  assert.ok(sorgu.filtreler.some(filtre => filtre.alan === 'entry_date' && filtre.islem === 'lte'));
});

test('geçersiz ürün veya bölge için veritabanına sorgu gitmez', async t => {
  const { istek, islemler } = await katalogIcinSunucuAc(t);
  for (const yol of ['/abc/gecmis?region_id=4', '/12/gecmis', '/12/gecmis?region_id=0',
    '/12/magazalar?region_id=x', '/12/magazalar?region_id=9007199254740993']) {
    const yanit = await istek(yol);
    assert.equal(yanit.status, 422, yol);
  }
  assert.equal(islemler.length, 0);
});
