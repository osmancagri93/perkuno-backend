const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'development';
process.env.SUPABASE_URL = 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY = 'test-anon';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service';

const { uygulamaOlustur } = require('../src/uygulama');

test('Fiyat API sağlık, JSON 404 ve yerel panel yollarını sunar', async () => {
  const sunucu = uygulamaOlustur().listen(0, '127.0.0.1');
  try {
    await new Promise(resolve => sunucu.once('listening', resolve));
    const adres = `http://127.0.0.1:${sunucu.address().port}`;
    const saglik = await fetch(`${adres}/health`);
    assert.equal(saglik.status, 200);
    assert.equal((await saglik.json()).panel, 'fiyat');

    const bilinmeyen = await fetch(`${adres}/api/bilinmeyen`);
    assert.equal(bilinmeyen.status, 404);
    assert.match(bilinmeyen.headers.get('content-type'), /application\/json/);

    const panel = await fetch(`${adres}/login.html`);
    assert.equal(panel.status, 200);
    assert.match(await panel.text(), /Giriş Yap/);
  } finally {
    await new Promise((resolve, reject) => sunucu.close(hata => hata ? reject(hata) : resolve()));
  }
});
