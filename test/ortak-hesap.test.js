const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabaseAdmin } = require('../src/config/supabase');
const { uygulamaOlustur } = require('../src/uygulama');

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
