const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabaseAdmin } = require('../src/config/supabase');
const { uygulamaOlustur } = require('../src/uygulama');

const kullaniciId = '11111111-1111-4111-8111-111111111111';
const fiyatId = '22222222-2222-4222-8222-222222222222';

async function sunucuyuAc(t, sahipId) {
  let yuklemeSayisi = 0;
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({
    data: { user: { id: kullaniciId } }, error: null,
  }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    const sorgu = {
      select: () => sorgu, eq: () => sorgu,
      maybeSingle: async () => ({ data: tablo === 'price_entries'
        ? { id: fiyatId, user_id: sahipId, status: 'pending' } : null, error: null }),
      then: (basari, hata) => Promise.resolve(tablo === 'user_roles'
        ? { data: [{ roles: { role_name: 'price_user' } }], error: null }
        : { data: [], error: null }).then(basari, hata),
    };
    return sorgu;
  });
  t.mock.method(supabaseAdmin.storage, 'from', () => ({
    upload: async () => { yuklemeSayisi++; return { error: null }; },
    remove: async () => ({ error: null }),
  }));
  t.mock.method(supabaseAdmin, 'rpc', async () => ({ data: { repeated: false }, error: null }));
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  await new Promise(tamam => sunucu.once('listening', tamam));
  t.after(() => new Promise(tamam => sunucu.close(tamam)));
  return { adres: `http://127.0.0.1:${sunucu.address().port}`, yuklemeSayisi: () => yuklemeSayisi };
}

test('Başka kullanıcının fiyat kaydına kanıt yüklenmez', async t => {
  const { adres, yuklemeSayisi } = await sunucuyuAc(t, '33333333-3333-4333-8333-333333333333');
  const form = new FormData();
  form.append('foto', new Blob([Buffer.from('x')], { type: 'image/png' }), 'foto.png');
  const yanit = await fetch(`${adres}/api/prices/${fiyatId}/kanit/urun_onu`, {
    method: 'POST', headers: { Authorization: 'Bearer deneme' }, body: form,
  });
  assert.equal(yanit.status, 404);
  assert.equal(yuklemeSayisi(), 0);
});

test('Geçerli fotoğraf özel depoya ve koşullu veritabanı yordamına gönderilir', async t => {
  const { adres, yuklemeSayisi } = await sunucuyuAc(t, kullaniciId);
  const resim = await sharp({ create: { width: 10, height: 10, channels: 3,
    background: '#2455e8' } }).png().toBuffer();
  const form = new FormData();
  form.append('foto', new Blob([resim], { type: 'image/png' }), 'urun.png');
  const yanit = await fetch(`${adres}/api/prices/${fiyatId}/kanit/urun_onu`, {
    method: 'POST', headers: { Authorization: 'Bearer deneme' }, body: form,
  });
  assert.equal(yanit.status, 201);
  assert.deepEqual(await yanit.json(), { tur: 'urun_onu', repeated: false });
  assert.equal(yuklemeSayisi(), 1);
});
