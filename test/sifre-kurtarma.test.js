const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { supabase } = require('../src/config/supabase');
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

test('Fiyat şifre kurtarma ortak anket sıfırlama sayfasına yönlenir', async t => {
  let donusAdresi;
  t.mock.method(supabase.auth, 'resetPasswordForEmail', async (_eposta, ayarlar) => {
    donusAdresi = ayarlar.redirectTo;
    return { data: {}, error: null };
  });
  await sunucuylaCalistir(async adres => {
    const yanit = await fetch(`${adres}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:3003' },
      body: JSON.stringify({ email: 'ornek@example.com' }),
    });
    assert.equal(yanit.status, 200);
  });
  assert.equal(donusAdresi, 'http://127.0.0.1:3001/reset-password.html');
});

test('E-posta servisi hata verirse başarı yanıtı üretilmez', async t => {
  t.mock.method(supabase.auth, 'resetPasswordForEmail', async () => ({
    data: null, error: { status: 503, message: 'E-posta servisi kullanılamıyor.' },
  }));
  t.mock.method(console, 'error', () => {});
  await sunucuylaCalistir(async adres => {
    const yanit = await fetch(`${adres}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:3003' },
      body: JSON.stringify({ email: 'ornek@example.com' }),
    });
    assert.equal(yanit.status, 502);
  });
});
