const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';

const { fotografiHazirla } = require('../src/utils/fotograf-isleme');

test('Yüklenen fotoğraf küçültülüp özel WebP kanıtına dönüştürülür; metadata taşınmaz', async () => {
  const veri = await sharp({ create: {
    width: 2200, height: 1000, channels: 3, background: '#2455e8',
  } }).jpeg().withExif({ IFD0: { Artist: 'Kişisel bilgi' } }).toBuffer();
  const sonuc = await fotografiHazirla({ buffer: veri, mimetype: 'image/jpeg' });
  assert.ok(sonuc);
  assert.match(sonuc.ozet, /^[0-9a-f]{64}$/);
  const meta = await sharp(sonuc.veri).metadata();
  assert.equal(meta.format, 'webp');
  assert.ok(meta.width <= 1800 && meta.height <= 1800);
  assert.equal(meta.exif, undefined);
});

test('SVG ve sahte görsel biçimi kanıt olarak kabul edilmez', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>');
  assert.equal(await fotografiHazirla({ buffer: svg, mimetype: 'image/png' }), null);
  assert.equal(await fotografiHazirla({ buffer: Buffer.from('not-image'), mimetype: 'image/jpeg' }), null);
});
