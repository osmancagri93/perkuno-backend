const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabaseAdmin } = require('../src/config/supabase');
const { uygulamaOlustur } = require('../src/uygulama');

async function katalogSunucusunuAc(t, yanitlar = {}) {
  const islemler = [];
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({
    data: { user: { id: 'kullanici-1' } }, error: null,
  }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    const islem = { tablo, filtreler: [], aralik: null, siralama: [] };
    islemler.push(islem);
    const sorgu = {
      select: alanlar => { islem.secim = alanlar; return sorgu; },
      eq: (alan, deger) => { islem.filtreler.push({ alan, deger }); return sorgu; },
      ilike: (alan, deger) => { islem.filtreler.push({ alan, deger }); return sorgu; },
      in: (alan, deger) => { islem.filtreler.push({ alan, deger }); return sorgu; },
      gte: (alan, deger) => { islem.filtreler.push({ alan, deger }); return sorgu; },
      lte: (alan, deger) => { islem.filtreler.push({ alan, deger }); return sorgu; },
      is: (alan, deger) => { islem.filtreler.push({ alan, deger }); return sorgu; },
      order: (alan, ayarlar) => { islem.siralama.push({ alan, ayarlar }); return sorgu; },
      limit: sinir => { islem.sinir = sinir; return sorgu; },
      range: (baslangic, bitis) => { islem.aralik = [baslangic, bitis]; return sorgu; },
      maybeSingle: async () => {
        const yanit = typeof yanitlar[tablo] === 'function'
          ? yanitlar[tablo](islem) : yanitlar[tablo];
        return { data: Array.isArray(yanit?.data) ? yanit.data[0] || null : yanit?.data || null,
          error: yanit?.error || null };
      },
      then: (cozum, hata) => Promise.resolve((typeof yanitlar[tablo] === 'function'
        ? yanitlar[tablo](islem) : yanitlar[tablo]) || {
        data: [], count: 0, error: null,
      }).then(cozum, hata),
    };
    return sorgu;
  });

  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  await new Promise(cozum => sunucu.once('listening', cozum));
  t.after(() => new Promise((cozum, hata) =>
    sunucu.close(sorun => sorun ? hata(sorun) : cozum())));
  return {
    islemler,
    istek: yol => fetch(`http://127.0.0.1:${sunucu.address().port}/api/katalog/urunler${yol}`, {
      headers: { Authorization: 'Bearer deneme' },
    }),
  };
}

test('Barkod baştaki sıfırları koruyarak tam eşleşir; yinelenen ürünler ve bölgesel fiyat döner', async t => {
  const barkod = '000123456789';
  const bugun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const { istek, islemler } = await katalogSunucusunuAc(t, {
    products: { data: [
      { id: 11, name: 'Ürün A', barcode: barkod },
      { id: 12, name: 'Ürün B', barcode: barkod },
    ], count: 2, error: null },
    urun_bolge_guncel_fiyatlari_v1: { data: [
      { product_id: 11, region_id: 4, fiyat: 19.95, store_name: 'Mağaza', bolge_adi: 'Kadıköy' },
    ], error: null },
    retailer_reference_prices: islem => ({ data:
      islem.filtreler.some(filtre => filtre.alan === 'location_scope' && filtre.deger === 'region')
        ? [{ id: 1, product_id: 11, store_id: 'magaza-1', region_id: 4, location_scope: 'region',
          price: 18.75, currency: 'TRY', observed_on: bugun, valid_until: bugun,
          source_type: 'retailer_site', source_url: 'https://example.com/urun',
          stores: { store_name: 'BİM', status: 'active' }, regions: { bolge_adi: 'Kadıköy' } }]
        : [{ id: 2, product_id: 12, store_id: 'magaza-2', region_id: null, location_scope: 'unlocated_web',
          price: 17.5, currency: 'TRY', observed_on: bugun, valid_until: bugun,
          source_type: 'retailer_site', source_url: 'https://example.com/urun-2',
          stores: { store_name: 'Migros', status: 'active' }, regions: null }], error: null }),
  });

  const yanit = await istek(`?barcode=${barkod}&region_id=4&page=2`);
  assert.equal(yanit.status, 200);
  const sonuc = await yanit.json();
  assert.equal(sonuc.total, 2);
  assert.equal(sonuc.page, 2);
  assert.equal(sonuc.limit, 50);
  assert.deepEqual(sonuc.data.map(urun => urun.id), [11, 12]);
  assert.equal(sonuc.data[0].guncel_fiyat.fiyat, 19.95);
  assert.equal(sonuc.data[0].guncel_fiyat.bolge_adi, 'Kadıköy');
  assert.equal(sonuc.data[1].guncel_fiyat, null);
  assert.equal(sonuc.data[0].referans_fiyat.magaza_adi, 'BİM');
  assert.equal(sonuc.data[0].referans_fiyat.fiyat, 18.75);
  assert.equal(sonuc.data[0].referans_fiyat.fiyat_turu, 'referans');
  assert.equal(sonuc.data[0].referans_fiyat.konum_kapsami, 'region');
  assert.equal(sonuc.data[0].konumsuz_referans_fiyat, null);
  assert.equal(sonuc.data[1].referans_fiyat, null);
  assert.equal(sonuc.data[1].konumsuz_referans_fiyat.konum_kapsami, 'unlocated_web');
  assert.equal(sonuc.data[1].konumsuz_referans_fiyat.region_id, null);

  const urunSorgusu = islemler.find(islem => islem.tablo === 'products');
  assert.deepEqual(urunSorgusu.aralik, [50, 99]);
  assert.deepEqual(urunSorgusu.filtreler, [
    { alan: 'is_published', deger: true }, { alan: 'id', deger: [11, 12] },
    { alan: 'barcode', deger: barkod },
  ]);
  const fiyatSorgusu = islemler.find(islem => islem.tablo === 'urun_bolge_guncel_fiyatlari_v1'
    && islem.filtreler.some(filtre => filtre.alan === 'region_id'));
  assert.match(fiyatSorgusu.secim, /\bbolge_adi\b/);
  assert.deepEqual(fiyatSorgusu.filtreler, [
    { alan: 'region_id', deger: 4 },
    { alan: 'product_id', deger: [11, 12] },
    { alan: 'entry_date', deger: new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(Date.now() - 29 * 86400000)) },
    { alan: 'entry_date', deger: bugun },
  ]);
});

test('Yeni gözlem sona erince eski uzun süreli fiyat yeniden gösterilmez', async t => {
  const gun = fark => {
    const tarih = new Date();
    tarih.setUTCDate(tarih.getUTCDate() + fark);
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul',
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(tarih);
  };
  const magaza = { store_name: 'A101', status: 'active' };
  const { istek } = await katalogSunucusunuAc(t, {
    products: { data: [{ id: 11, name: 'Ürün A' }], count: 1, error: null },
    retailer_reference_prices: islem => ({ data:
      islem.filtreler.some(filtre => filtre.alan === 'location_scope' && filtre.deger === 'region')
        ? [] : [
          { id: 2, product_id: 11, store_id: 'magaza-1', region_id: null,
            location_scope: 'unlocated_web', observed_on: gun(-2), valid_until: gun(-1),
            price: 90, stores: magaza },
          { id: 1, product_id: 11, store_id: 'magaza-1', region_id: null,
            location_scope: 'unlocated_web', observed_on: gun(-4), valid_until: gun(3),
            price: 100, stores: magaza },
        ], error: null }),
  });
  const yanit = await istek('?region_id=4');
  assert.equal(yanit.status, 200);
  const sonuc = await yanit.json();
  assert.equal(sonuc.total, 0);
  assert.deepEqual(sonuc.data, []);
  assert.equal(sonuc.data[0]?.konumsuz_referans_fiyat, undefined);
});

test('Süresi dolan son mağaza gözlemi katalogda yalnız tarihî etiketle döner', async t => {
  const dun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - 86400000));
  const fiyat = { id: 8, product_id: 11, store_id: 'magaza-1', region_id: null,
    location_scope: 'unlocated_web', observed_on: dun, valid_until: dun,
    price: 89.5, currency: 'TRY', source_url: 'https://example.com/urun',
    stores: { store_name: 'A101', status: 'active' } };
  const { istek } = await katalogSunucusunuAc(t, {
    products: { data: [{ id: 11, name: 'Ürün A' }], count: 1, error: null },
    retailer_reference_prices: { data: [fiyat], error: null },
  });
  const normal = await istek('');
  assert.equal((await normal.json()).total, 0);
  const katalog = await istek('?include_historical=1');
  assert.equal(katalog.status, 200);
  const urun = (await katalog.json()).data[0];
  assert.equal(urun.referans_fiyat, null);
  assert.equal(urun.konumsuz_referans_fiyat, null);
  assert.equal(urun.son_gozlem_fiyati.fiyat, 89.5);
  assert.equal(urun.son_gozlem_fiyati.guncel_mi, false);
  assert.equal(urun.son_gozlem_fiyati.gecerlilik_sonu, dun);
  const detay = await istek('/11');
  assert.equal(detay.status, 200);
  const kayit = await detay.json();
  assert.deepEqual(kayit.referans_fiyatlar, []);
  assert.deepEqual(kayit.konumsuz_referans_fiyatlar, []);
  assert.equal(kayit.tarihi_referans_fiyatlar[0].guncel_mi, false);
});

test('Geçersiz barkod ve metin+barkod birleşimi veritabanına gitmeden reddedilir', async t => {
  const { istek, islemler } = await katalogSunucusunuAc(t);
  for (const yol of [
    '?barcode=1234567',
    '?barcode=123456789012345',
    '?barcode=1234567A',
    '?barcode=000123456789%20',
    '?barcode=000123456789&barcode=000123456789',
    '?barcode=000123456789&q=sut',
    '?barcode=000123456789&q=',
  ]) {
    const yanit = await istek(yol);
    assert.equal(yanit.status, 422, yol);
  }
  assert.equal(islemler.length, 0);
});

test('Mevcut ürün adı araması barkod parametresi yokken korunur', async t => {
  const bugun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const { istek, islemler } = await katalogSunucusunuAc(t, {
    products: { data: [{ id: 11, name: 'Sut' }], count: 1, error: null },
    retailer_reference_prices: { data: [{ id: 1, product_id: 11,
      store_id: 'magaza-1', region_id: null, location_scope: 'unlocated_web',
      observed_on: bugun, valid_until: bugun, price: 20,
      stores: { store_name: 'A101', status: 'active' } }], error: null },
  });
  const yanit = await istek('?q=Sut&category_id=3');
  assert.equal(yanit.status, 200);
  const urunSorgusu = islemler.find(islem => islem.tablo === 'products');
  assert.deepEqual(urunSorgusu.filtreler, [
    { alan: 'is_published', deger: true },
    { alan: 'id', deger: [11] },
    { alan: 'name', deger: '%Sut%' },
    { alan: 'category_id', deger: 3 },
  ]);
});

test('Bölge seçilmediğinde bölgesel kaynak fiyatı örnek kapsamıyla döner', async t => {
  const bugun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const teklif = { id: 7, product_id: 21, store_id: 'magaza-1', region_id: 4,
    location_scope: 'region', observed_on: bugun, valid_until: bugun,
    price: 42.5, currency: 'TRY', source_url: 'https://example.com/urun',
    stores: { store_name: 'Migros', status: 'active' },
    regions: { bolge_adi: 'Kadıköy' } };
  const { istek, islemler } = await katalogSunucusunuAc(t, {
    products: islem => ({ data: islem.filtreler.some(filtre => filtre.alan === 'id'
      && filtre.deger.includes(21)) ? [{ id: 21, name: 'Örnek Ürün' }] : [],
    count: 1, error: null }),
    retailer_reference_prices: islem => ({ data: islem.filtreler.some(filtre =>
      filtre.alan === 'location_scope' && filtre.deger === 'unlocated_web') ? [] : [teklif],
    error: null }),
  });
  const yanit = await istek('');
  assert.equal(yanit.status, 200);
  const sonuc = await yanit.json();
  assert.equal(sonuc.total, 1);
  assert.equal(sonuc.data[0].referans_fiyat, null);
  assert.equal(sonuc.data[0].konumsuz_referans_fiyat, null);
  assert.equal(sonuc.data[0].ornek_fiyat.fiyat, 42.5);
  assert.equal(sonuc.data[0].ornek_fiyat.region_id, 4);
  assert.equal(sonuc.data[0].ornek_fiyat.bolge_adi, 'Kadıköy');
  assert.equal(sonuc.data[0].ornek_fiyat.konum_kapsami, 'region');
  assert.deepEqual(islemler.find(islem => islem.tablo === 'products')
    .filtreler.find(filtre => filtre.alan === 'id').deger, [21]);
});

test('Son 30 günlük onaylı kullanıcı fiyatı bölgesiyle örnek gösterilir', async t => {
  const bugun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const { istek, islemler } = await katalogSunucusunuAc(t, {
    products: { data: [{ id: 22, name: 'Örnek Süt' }], count: 1, error: null },
    urun_bolge_guncel_fiyatlari_v1: { data: [{ product_id: 22, region_id: 4,
      fiyat: 35.75, entry_date: bugun, store_name: 'Mağaza',
      bolge_adi: 'Kadıköy' }], error: null },
  });
  const yanit = await istek('');
  assert.equal(yanit.status, 200);
  const sonuc = await yanit.json();
  assert.equal(sonuc.total, 1);
  assert.equal(sonuc.data[0].ornek_fiyat.fiyat_turu, 'onayli');
  assert.equal(sonuc.data[0].ornek_fiyat.fiyat, 35.75);
  assert.equal(sonuc.data[0].ornek_fiyat.bolge_adi, 'Kadıköy');
  const kapsamSorgusu = islemler.find(islem => islem.tablo === 'urun_bolge_guncel_fiyatlari_v1');
  assert.ok(kapsamSorgusu.filtreler.some(filtre => filtre.alan === 'entry_date'));
});

test('Seçili bölgede başka bölge fiyatı ürünü kataloğa sokmaz', async t => {
  const bugun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const { istek, islemler } = await katalogSunucusunuAc(t, {
    retailer_reference_prices: { data: [{ id: 7, product_id: 21,
      store_id: 'magaza-1', region_id: 8, location_scope: 'region',
      observed_on: bugun, valid_until: bugun, price: 42.5,
      stores: { store_name: 'Migros', status: 'active' } }], error: null },
  });
  const yanit = await istek('?region_id=4');
  assert.equal(yanit.status, 200);
  const sonuc = await yanit.json();
  assert.equal(sonuc.total, 0);
  assert.deepEqual(sonuc.data, []);
  assert.equal(islemler.some(islem => islem.tablo === 'products'), false);
});

test('Fiyat bildirimi barkod veya adla fiyatsız ürünü bulur; katalog varsayılanı bulmaz', async t => {
  const barkod = '000123456789';
  const { istek, islemler } = await katalogSunucusunuAc(t, {
    products: { data: [{ id: 31, name: 'Fiyatsız ürün', barcode: barkod }],
      count: 1, error: null },
  });
  const normal = await istek(`?barcode=${barkod}`);
  assert.equal(normal.status, 200);
  assert.equal((await normal.json()).total, 0);
  assert.equal(islemler.some(islem => islem.tablo === 'products'), false);
  const katkı = await istek(`?barcode=${barkod}&include_unpriced=1`);
  assert.equal(katkı.status, 200);
  const sonuc = await katkı.json();
  assert.equal(sonuc.total, 1);
  assert.equal(sonuc.data[0].id, 31);
  assert.equal(sonuc.data[0].ornek_fiyat, null);
  const adAramasi = await istek('?q=Fiyats%C4%B1z&include_unpriced=1');
  assert.equal(adAramasi.status, 200);
  assert.equal((await adAramasi.json()).data[0].id, 31);
  assert.equal((await istek('?include_unpriced=1')).status, 422);
});
