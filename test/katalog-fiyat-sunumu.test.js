const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const panel = path.join(__dirname, '..', '..', '2BS Fiyat Paneli', 'user');
const liste = fs.readFileSync(path.join(panel, 'urunler.html'), 'utf8');
const detay = fs.readFileSync(path.join(panel, 'urun-detay.html'), 'utf8');
const betik = [...liste.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].at(-1)[1];
const urunSatiri = betik.slice(betik.indexOf('function urunSatiri(urun) {'), betik.indexOf('async function urunleriYukle'));

class Eleman {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.textContent = '';
    this.className = '';
    this.classList = { add: sinif => { this.className += ` ${sinif}`; } };
  }
  append(...cocuklar) { this.children.push(...cocuklar); }
}

function metin(dugum) {
  return [dugum.textContent, ...dugum.children.map(metin)].join(' ');
}

function kart(urun, bolge = '3') {
  const secim = { value: bolge, selectedOptions: [{ textContent: 'İstanbul / Kadıköy' }] };
  const baglam = vm.createContext({
    document: {
      createElement: tag => new Eleman(tag),
      createTextNode: yazi => Object.assign(new Eleman('#text'), { textContent: yazi }),
      getElementById: () => secim,
    },
    urunGorseliOlustur: () => new Eleman('div'),
    URLSearchParams,
  });
  vm.runInContext(urunSatiri, baglam);
  baglam.urun = urun;
  return vm.runInContext('urunSatiri(urun)', baglam);
}

const urun = { id: 48, name: 'Eti Lifalif', unit_size: '350 g', product_categories: { name: 'Gıda' } };

test('Kaynaklı bölgesel fiyat ana tutar olarak kapsamıyla görünür', () => {
  const sonuc = metin(kart({ ...urun, referans_fiyat: {
    fiyat: 103.95, konum_kapsami: 'region', region_id: 3,
    magaza_adi: 'Migros', gozlem_tarihi: '2026-11-28',
    kaynak_notu: 'Moda M Migros / Tıkla Gel Al; barkod doğrulanmadı',
  } }));
  assert.match(sonuc, /₺103,95/);
  assert.match(sonuc, /Mağaza kaynaklı fiyat/);
  assert.match(sonuc, /Kullanıcı gözlemi değil/);
  assert.match(sonuc, /Moda M Migros/);
  assert.doesNotMatch(sonuc, /onaylı fiyat bekleniyor|Yeni fiyat bildirebilirsiniz/);
});

test('Güncel fiyat bulunmayan ürün için katalog kartı çizilmez', () => {
  assert.equal(kart(urun), null);
});

test('Süresi dolmuş mağaza tutarı katalogda güncel değil etiketiyle görünür', () => {
  const sonuc = metin(kart({ ...urun, son_gozlem_fiyati: {
    fiyat: 89.5, magaza_adi: 'A101', konum_kapsami: 'unlocated_web',
    gozlem_tarihi: '2026-11-28', gecerlilik_sonu: '2026-12-05',
    guncel_mi: false,
  } }, ''));
  assert.match(sonuc, /₺89,50/);
  assert.match(sonuc, /Güncel değil/);
  assert.match(sonuc, /2026-11-28/);
});

test('Bölge seçilmemişken örnek mağaza fiyatı tutar ve kaynak bölgesiyle görünür', () => {
  const sonuc = kart({ ...urun, ornek_fiyat: {
    fiyat_turu: 'referans', fiyat: 103.95, konum_kapsami: 'region',
    region_id: 3, bolge_adi: 'İstanbul / Kadıköy', magaza_adi: 'Migros',
    gozlem_tarihi: '2026-11-30', kaynak_notu: 'Moda M Migros; barkod doğrulanmadı',
  } }, '');
  assert.match(metin(sonuc), /₺103,95/);
  assert.match(metin(sonuc), /Örnek mağaza fiyatı; genel fiyat değil/);
  assert.match(sonuc.children[0].href, /region_id=3/);
});

test('Konumsuz web fiyatı bölgesel fiyat gibi sunulmaz', () => {
  const sonuc = metin(kart({ ...urun, konumsuz_referans_fiyat: {
    fiyat: 100, konum_kapsami: 'unlocated_web', region_id: null,
    magaza_adi: 'A101', gozlem_tarihi: '2026-11-28',
  } }));
  assert.match(sonuc, /₺100,00/);
  assert.match(sonuc, /Konumu doğrulanmamış web fiyatı/);
  assert.match(sonuc, /seçtiğiniz bölge için doğrulanmadı/);
  assert.doesNotMatch(sonuc, /Mağaza kaynaklı fiyat · Kullanıcı gözlemi değil/);
});

test('Ürün detayındaki betik geçerli JavaScript olarak ayrıştırılır', () => {
  const detayBetigi = [...detay.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].at(-1)[1];
  new vm.Script(detayBetigi);
});
