const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sharp = require('sharp');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabaseAdmin } = require('../src/config/supabase');
const { uygulamaOlustur } = require('../src/uygulama');
const { basvuruBilgileriniHazirla } = require('../src/routes/urun-basvurulari');
const kullaniciId = '11111111-1111-4111-8111-111111111111';
const basvuruId = '22222222-2222-4222-8222-222222222222';
const istekId = '33333333-3333-4333-8333-333333333333';

test('Kullanıcı ürün önerme ekranı betiği derlenir ve kullandığı alanlar vardır', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', '2BS Fiyat Paneli',
    'user', 'urun-oner.html'), 'utf8');
  const betik = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .map(eslesme => eslesme[1]).find(icerik => icerik.trim());
  new vm.Script(betik);
  for (const eslesme of betik.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g)) {
    assert.match(html, new RegExp('\\bid=["\\\']' + eslesme[1] + '["\\\']'));
  }
});

test('Başvuru alanları sınırlandırılır ve barkod başındaki sıfırlar korunur', () => {
  const bilgiler = basvuruBilgileriniHazirla({
    istek_id: istekId, ad: '  Çay  ', barkod: '01234567', birim: '1 kg', kategori_id: '3',
  });
  assert.equal(bilgiler.p_ad, 'Çay');
  assert.equal(bilgiler.p_barkod, '01234567');
  assert.equal(bilgiler.p_kategori_id, 3);
  assert.equal(basvuruBilgileriniHazirla({ istek_id: istekId, ad: 'Çay', barkod: '12A45678' }), null);
  assert.equal(basvuruBilgileriniHazirla({ istek_id: istekId, ad: 'Çay', kullanici_id: kullaniciId }), null);
});

test('Başvuru kimlikten açılır, barkod çakışması 409 olur ve başkasının fotoğrafı eklenmez', async t => {
  let sonRpc = null;
  let rpcHatasi = null;
  let sahip = kullaniciId;
  let yuklemeSayisi = 0;
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({
    data: { user: { id: kullaniciId } }, error: null,
  }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    const sorgu = {
      select: () => sorgu, eq: () => sorgu, order: () => sorgu, range: () => sorgu,
      maybeSingle: async () => ({ data: tablo === 'urun_basvurulari'
        ? { id: basvuruId, durum: 'incelemede', kullanici_id: sahip } : null, error: null }),
      then: (basari, hata) => Promise.resolve(tablo === 'user_roles'
        ? { data: [{ roles: { role_name: 'price_user' } }], error: null }
        : { data: [], count: 0, error: null }).then(basari, hata),
    };
    if (tablo === 'urun_basvurulari') {
      sorgu.maybeSingle = async () => ({ data: sahip === kullaniciId
        ? { id: basvuruId, durum: 'incelemede' } : null, error: null });
    }
    return sorgu;
  });
  t.mock.method(supabaseAdmin, 'rpc', async (ad, bilgiler) => {
    sonRpc = { ad, bilgiler };
    return rpcHatasi ? { data: null, error: rpcHatasi }
      : { data: { id: basvuruId, repeated: false }, error: null };
  });
  t.mock.method(supabaseAdmin.storage, 'from', () => ({
    upload: async () => { yuklemeSayisi++; return { error: null }; },
    remove: async () => ({ error: null }),
  }));
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  await new Promise(tamam => sunucu.once('listening', tamam));
  t.after(() => new Promise(tamam => sunucu.close(tamam)));
  const adres = 'http://127.0.0.1:' + sunucu.address().port;
  const basliklar = { Authorization: 'Bearer deneme', 'Content-Type': 'application/json' };
  const girdi = { istek_id: istekId, ad: 'Çay', barkod: '01234567', birim: '1 kg', kategori_id: 3 };
  const sonuc = await fetch(adres + '/api/urun-basvurulari', {
    method: 'POST', headers: basliklar, body: JSON.stringify(girdi),
  });
  assert.equal(sonuc.status, 201);
  assert.equal(sonRpc.ad, 'urun_basvurusu_olustur_v1');
  assert.equal(sonRpc.bilgiler.p_kullanici_id, kullaniciId);
  assert.equal(sonRpc.bilgiler.p_barkod, '01234567');

  rpcHatasi = { message: 'BARCODE_EXISTS' };
  const cakisma = await fetch(adres + '/api/urun-basvurulari', {
    method: 'POST', headers: basliklar, body: JSON.stringify(girdi),
  });
  assert.equal(cakisma.status, 409);

  sahip = '44444444-4444-4444-8444-444444444444';
  const form = new FormData();
  form.append('foto', new Blob([Buffer.from('x')], { type: 'image/png' }), 'urun.png');
  const foto = await fetch(adres + '/api/urun-basvurulari/' + basvuruId + '/fotograf', {
    method: 'POST', headers: { Authorization: 'Bearer deneme' }, body: form,
  });
  assert.equal(foto.status, 404);
  assert.equal(yuklemeSayisi, 0);

  sahip = kullaniciId;
  rpcHatasi = null;
  const resim = await sharp({ create: { width: 10, height: 10,
    channels: 3, background: '#2455e8' } }).png().toBuffer();
  const gecerliForm = new FormData();
  gecerliForm.append('foto', new Blob([resim], { type: 'image/png' }), 'urun.png');
  const yukleme = await fetch(adres + '/api/urun-basvurulari/' + basvuruId + '/fotograf', {
    method: 'POST', headers: { Authorization: 'Bearer deneme' }, body: gecerliForm,
  });
  assert.equal(yukleme.status, 201);
  assert.equal(yuklemeSayisi, 1);
  assert.equal(sonRpc.ad, 'urun_basvuru_fotografini_kaydet_v1');
  assert.match(sonRpc.bilgiler.p_yol,
    /^11111111-1111-4111-8111-111111111111\/basvuru\/22222222-2222-4222-8222-222222222222\/[0-9a-f]{64}\.webp$/);
});
