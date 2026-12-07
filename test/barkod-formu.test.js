const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sayfa = fs.readFileSync(path.join(__dirname, '..', '..', '2BS Fiyat Paneli', 'user', 'price-entry.html'), 'utf8');
const betik = [...sayfa.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
  .map(eslesme => eslesme[1]).find(icerik => icerik.includes('async function barkodaGoreUrunAra'));

function alanOlustur(secenekli = false) {
  return {
    value: '', textContent: '', disabled: false, options: [], olaylar: {},
    addEventListener(ad, islev) { this.olaylar[ad] = islev; },
    replaceChildren(...cocuklar) {
      this.options = cocuklar;
      if (secenekli) this.value = cocuklar[0]?.value || '';
    },
    add(secenek) { this.options.push(secenek); },
    reportValidity() { return true; },
    prepend() {},
    reset() { this.value = ''; },
    requestSubmit() {},
  };
}

function fiyatFormuKur() {
  const adlar = [
    'priceForm', 'saveBtn', 'saveNewBtn', 'peStore', 'peRegion', 'peProductSearch',
    'peProduct', 'peProductName', 'peBrand', 'pePrice', 'peNote', 'peBarcode',
    'peBarcodeStatus', 'peBarcodeSearch', 'peUrunOner', 'peBarcodeScan', 'peBarcodeStop',
    'peBarcodeVideo', 'bugunToplam', 'bugunOnaylanan', 'bugunBekleyen',
  ];
  const alanlar = Object.fromEntries(adlar.map(ad => [ad, alanOlustur(['peStore', 'peRegion', 'peProduct'].includes(ad))]));
  const hatalar = [];
  const gonderimler = [];
  let barcodeSonucunuVer;
  const barcodeBekle = new Promise(coz => { barcodeSonucunuVer = coz; });
  const ortam = {
    URLSearchParams, setTimeout, clearTimeout,
    crypto: { randomUUID: () => '123e4567-e89b-42d3-a456-426614174000' },
    Option: class { constructor(text, value) { this.text = text; this.value = value; } },
    document: { getElementById: ad => alanlar[ad], createElement: () => alanOlustur() },
    location: { search: '', href: '' },
    requireAuth() {}, clearFormError() {},
    showFormError(_form, mesaj) { hatalar.push(mesaj); },
    setButtonLoading() {},
    barkodTarayicisiKur: () => ({ durdur() {} }),
    api: {
      magazalar: async () => [{ id: 1, store_name: 'Mağaza' }],
      bolgeler: async () => [{ id: 2, bolge_adi: 'Bölge' }],
      urunler: async () => ({ data: [{ id: 10, name: 'Eski ürün' }] }),
      katalogUrunleri: () => barcodeBekle,
      priceToday: async () => ({ total: 0, approved: 0, pending: 0 }),
      priceCreate: async payload => { gonderimler.push(payload); },
    },
  };
  vm.runInNewContext(betik, ortam);
  return { alanlar, hatalar, gonderimler, barcodeSonucunuVer };
}

test('Barkod değişince eski ürün gönderilmez; sorgu bitmeden fiyat kaydedilmez', async () => {
  const { alanlar, hatalar, gonderimler, barcodeSonucunuVer } = fiyatFormuKur();
  await new Promise(setImmediate);
  alanlar.peStore.value = '1';
  alanlar.peRegion.value = '2';
  alanlar.pePrice.value = '25.50';
  alanlar.peProduct.value = '10';
  alanlar.peProductName.value = 'Serbest ad';

  alanlar.peBarcode.value = '0123456789012';
  alanlar.peBarcode.olaylar.input();
  assert.equal(alanlar.peProduct.value, '');
  await alanlar.priceForm.olaylar.submit({ preventDefault() {} });
  assert.equal(gonderimler.length, 0);
  assert.match(hatalar.at(-1), /barkodu yeniden arayın/);

  alanlar.peBarcodeSearch.olaylar.click();
  await new Promise(setImmediate);
  await alanlar.priceForm.olaylar.submit({ preventDefault() {} });
  assert.equal(gonderimler.length, 0);
  assert.match(hatalar.at(-1), /araması tamamlanmadan/);

  barcodeSonucunuVer({ data: [{ id: 22, name: 'Yeni ürün' }], total: 1 });
  await new Promise(setImmediate);
  assert.equal(alanlar.peProduct.value, '22');
  await alanlar.priceForm.olaylar.submit({ preventDefault() {} });
  assert.equal(gonderimler.length, 1);
  assert.equal(gonderimler[0].product_id, 22);
});
