const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dosya = path.join(__dirname, '..', '..', '2BS Fiyat Paneli', 'js', 'profil-fotografi.js');

test('Ortak profil fotoğrafı gösterilir, bozuk görselde baş harflere dönülür', () => {
  const eleman = {
    textContent: '?', fotograf: null,
    replaceChildren(fotograf) { this.fotograf = fotograf; },
    contains(fotograf) { return this.fotograf === fotograf; },
  };
  const ortam = {
    URL, location: { origin: 'https://tobusinessservice.com' },
    document: { createElement: () => ({ style: {} }) },
  };
  vm.runInNewContext(fs.readFileSync(dosya, 'utf8'), ortam);
  ortam.profilFotografiniGoster(eleman, {
    ad: 'Ayşe', soyad: 'Yılmaz',
    profile_photo_url: 'https://ornek.supabase.co/storage/v1/object/public/profil-fotograflari/ayse.jpg',
  });
  assert.equal(eleman.fotograf.alt, 'Profil fotoğrafı');
  assert.match(eleman.fotograf.src, /profil-fotograflari\/ayse\.jpg$/);
  eleman.fotograf.onerror();
  assert.equal(eleman.textContent, 'AY');
});

test('Güvensiz fotoğraf adresi kullanılmaz', () => {
  let gorselOlusturuldu = false;
  const eleman = { textContent: '', replaceChildren() { gorselOlusturuldu = true; } };
  const ortam = {
    URL, location: { origin: 'https://tobusinessservice.com' },
    document: { createElement: () => { gorselOlusturuldu = true; return { style: {} }; } },
  };
  vm.runInNewContext(fs.readFileSync(dosya, 'utf8'), ortam);
  ortam.profilFotografiniGoster(eleman, {
    ad: 'Ayşe', soyad: 'Yılmaz', profile_photo_url: 'javascript:alert(1)',
  });
  assert.equal(eleman.textContent, 'AY');
  assert.equal(gorselOlusturuldu, false);
});
