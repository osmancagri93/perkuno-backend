const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';
process.env.NODE_ENV = 'development';

const { uygulamaOlustur } = require('../src/uygulama');
const { sayisalToplam } = require('../src/routes/rewards');

function paneliDogrula(dosya) {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', '2BS Fiyat Paneli', dosya), 'utf8');
  const betikler = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .map(eslesme => eslesme[1]).filter(Boolean);
  assert.ok(betikler.length > 0, `${dosya}: sayfa betiği bulunamadı`);
  for (const betik of betikler) {
    new vm.Script(betik, { filename: dosya });
    for (const eslesme of betik.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g)) {
      assert.match(html, new RegExp(`\\bid=["']${eslesme[1]}["']`),
        `${dosya}: ${eslesme[1]} alanı HTML içinde yok`);
    }
  }
}

test('Fiyat ve mağaza formlarının betikleri gerçek HTML alanlarına bağlanır', () => {
  paneliDogrula('user/price-entry.html');
  paneliDogrula('register-store.html');
});

test('Fiyat panelinin tüm sayfa betikleri sözdizimi açısından geçerlidir', () => {
  const panelDizini = path.join(__dirname, '..', '..', '2BS Fiyat Paneli');
  const dizinler = [panelDizini];
  while (dizinler.length) {
    const dizin = dizinler.pop();
    for (const giris of fs.readdirSync(dizin, { withFileTypes: true })) {
      const dosya = path.join(dizin, giris.name);
      if (giris.isDirectory()) dizinler.push(dosya);
      else if (giris.name.endsWith('.html')) {
        const html = fs.readFileSync(dosya, 'utf8');
        for (const eslesme of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
          if (eslesme[1].trim()) new vm.Script(eslesme[1], { filename: dosya });
        }
      }
    }
  }
});

test('PostgreSQL sayısal metinleri ödül toplamında birleştirilmez', () => {
  assert.equal(sayisalToplam([{ amount: '10.00' }, { amount: '2.50' }], 'amount'), 12.5);
  assert.equal(sayisalToplam([{ credit: '100' }, { credit: 25 }], 'credit'), 125);
});

test('Yetkisiz katalog isteği ve geçersiz kayıt alanı reddedilir', async () => {
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(cozum => sunucu.once('listening', cozum));
    const adres = `http://127.0.0.1:${sunucu.address().port}`;
    const katalog = await fetch(`${adres}/api/katalog/urunler`);
    assert.equal(katalog.status, 401);
    const kayit = await fetch(`${adres}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ornek@example.com', password: '12345678',
        ad: 'Ali', soyad: 'Yılmaz', panel: 'survey' }),
    });
    assert.equal(kayit.status, 422);
  } finally {
    await new Promise((cozum, hata) => sunucu.close(sorun => sorun ? hata(sorun) : cozum()));
  }
});
