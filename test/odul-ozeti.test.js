'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabaseAdmin } = require('../src/config/supabase');
const { uygulamaOlustur } = require('../src/uygulama');

async function denemeSunucusu(t, kayitlar, ayarlar = {}) {
  const sorgular = [];
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({
    data: { user: { id: 'kullanici-1' } }, error: null,
  }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    assert.equal(tablo, 'rewards');
    const islem = { filtreler: [], siralama: [] };
    sorgular.push(islem);
    const sorgu = {
      select(alanlar, secenekler) { islem.alanlar = alanlar; islem.secenekler = secenekler; return sorgu; },
      eq(alan, deger) { islem.filtreler.push([alan, deger]); return sorgu; },
      gt(alan, deger) { islem.esik = [alan, deger]; return sorgu; },
      order(alan, secenekler) { islem.siralama.push([alan, secenekler]); return sorgu; },
      limit(sayi) { islem.limit = sayi; return sorgu; },
      range(baslangic, bitis) { islem.aralik = [baslangic, bitis]; return sorgu; },
      then(cozum, hata) {
        const yanit = () => {
          if (ayarlar.hataEsigi !== undefined && (islem.esik?.[1] || 0) >= ayarlar.hataEsigi) {
            return { data: null, count: null, error: { message: 'Veritabanı bağlantısı kesildi.' } };
          }
          let satirlar = kayitlar.filter(kayit => kayit.user_id === 'kullanici-1');
          if (islem.esik) satirlar = satirlar.filter(kayit => kayit.id > islem.esik[1]);
          satirlar.sort((a, b) => islem.siralama[0]?.[1]?.ascending === false ? b.id - a.id : a.id - b.id);
          const count = satirlar.length;
          if (ayarlar.ilkSayfaBos && !islem.esik) satirlar = [];
          if (islem.aralik) satirlar = satirlar.slice(islem.aralik[0], islem.aralik[1] + 1);
          if (islem.limit) satirlar = satirlar.slice(0, islem.limit);
          satirlar = satirlar.slice(0, ayarlar.sunucuSatirTavani || 1000);
          return { data: satirlar, count: islem.secenekler?.count ? count : null, error: null };
        };
        return Promise.resolve().then(yanit).then(cozum, hata);
      },
    };
    return sorgu;
  });
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  await new Promise(cozum => sunucu.once('listening', cozum));
  t.after(() => new Promise((cozum, hata) => sunucu.close(sorun => sorun ? hata(sorun) : cozum())));
  return {
    sorgular,
    istek: yol => fetch(`http://127.0.0.1:${sunucu.address().port}/api/rewards${yol}`, {
      headers: { Authorization: 'Bearer deneme' },
    }),
  };
}

test('Özet 1000 üzeri ödülü küçük sunucu satır tavanında da eksiksiz sayar', async t => {
  const durumlar = ['approved', 'paid', 'pending', 'cancelled'];
  const kayitlar = Array.from({ length: 1205 }, (_, sira) => ({
    id: sira + 1, user_id: 'kullanici-1', amount: '1.25', credit: '10',
    status: durumlar[sira % durumlar.length], created_at: '2026-01-01T12:00:00Z',
  }));
  kayitlar.push({ id: 1206, user_id: 'baska-kullanici', amount: '9999.00', credit: 0, status: 'paid' });
  const { istek, sorgular } = await denemeSunucusu(t, kayitlar, { sunucuSatirTavani: 100 });
  const yanit = await istek('/summary');
  assert.equal(yanit.status, 200);
  const ozet = await yanit.json();
  const say = durum => kayitlar.filter(kayit => kayit.user_id === 'kullanici-1' && kayit.status === durum).length;
  assert.equal(ozet.complete, true);
  assert.equal(ozet.total_rewards, 1205);
  assert.equal(ozet.total_earned, say('paid') * 1.25);
  assert.equal(ozet.pending_amount, (say('approved') + say('pending')) * 1.25);
  assert.equal(ozet.approved_amount, (say('approved') + say('paid')) * 1.25);
  assert.equal(ozet.review_amount, say('pending') * 1.25);
  assert.equal(ozet.total_credit, (say('approved') + say('paid')) * 10);
  assert.equal(ozet.approved_count, say('approved') + say('paid'));
  assert.equal(ozet.review_count, say('pending'));
  assert.ok(sorgular.length >= 13);
  assert.ok(sorgular.some(sorgu => sorgu.esik?.[1] > 1000));
  assert.ok(sorgular.every(sorgu => sorgu.filtreler.some(([alan, deger]) =>
    alan === 'user_id' && deger === 'kullanici-1')));
});

test('Ödül geçmişi sayfalı döner ve liste tamamlanmış olarak işaretlenir', async t => {
  const kayitlar = Array.from({ length: 45 }, (_, sira) => ({
    id: sira + 1, user_id: 'kullanici-1', amount: '2.00', status: 'approved',
    created_at: '2026-01-01T12:00:00Z',
  }));
  const { istek, sorgular } = await denemeSunucusu(t, kayitlar);
  const yanit = await istek('/?page=2&limit=20');
  assert.equal(yanit.status, 200);
  const sonuc = await yanit.json();
  assert.equal(sonuc.complete, true);
  assert.equal(sonuc.total, 45);
  assert.equal(sonuc.page, 2);
  assert.equal(sonuc.data.length, 20);
  assert.equal(sonuc.data[0].id, 25);
  assert.deepEqual(sorgular[0].aralik, [20, 39]);
  assert.deepEqual(sorgular[0].secenekler, { count: 'exact' });
});

test('Özet taraması hata alınca kısmi toplam döndürmez', async t => {
  const kayitlar = Array.from({ length: 220 }, (_, sira) => ({
    id: sira + 1, user_id: 'kullanici-1', amount: '5.00', credit: 0, status: 'approved',
  }));
  const { istek } = await denemeSunucusu(t, kayitlar, { sunucuSatirTavani: 100, hataEsigi: 100 });
  const yanit = await istek('/summary');
  assert.equal(yanit.status, 503);
  const sonuc = await yanit.json();
  assert.match(sonuc.error, /eksiksiz hesaplanamadı/);
  assert.equal(sonuc.total_earned, undefined);
});

test('Özet ilk sayfa boş ama veritabanı sayısı doluysa kısmi toplamı reddeder', async t => {
  const { istek } = await denemeSunucusu(t, [
    { id: 1, user_id: 'kullanici-1', amount: '10.00', credit: 1, status: 'approved' },
  ], { ilkSayfaBos: true });
  const yanit = await istek('/summary');
  assert.equal(yanit.status, 503);
  assert.match((await yanit.json()).error, /eksiksiz hesaplanamadı/);
});

test('Liste satır tavanıyla kısalırsa eksik geçmiş başarı gibi gösterilmez', async t => {
  const kayitlar = Array.from({ length: 35 }, (_, sira) => ({
    id: sira + 1, user_id: 'kullanici-1', amount: '5.00', status: 'approved',
  }));
  const { istek } = await denemeSunucusu(t, kayitlar, { sunucuSatirTavani: 10 });
  const yanit = await istek('/?page=1&limit=20');
  assert.equal(yanit.status, 503);
  assert.match((await yanit.json()).error, /eksiksiz alınamadı/);
});

test('Geçersiz sayfa ve limitler reddedilir', async t => {
  const { istek } = await denemeSunucusu(t, []);
  for (const yol of ['/?page=0', '/?page=-1', '/?limit=101', '/?limit=2.5']) {
    assert.equal((await istek(yol)).status, 422);
  }
});
