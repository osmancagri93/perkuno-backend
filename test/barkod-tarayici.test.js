const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dosya = path.join(__dirname, '..', '..', '2BS Fiyat Paneli', 'js', 'barkod-tarayici.js');
const kod = fs.readFileSync(dosya, 'utf8');

function ortamOlustur({ guvenli = true, kamera = null, algilayici = null } = {}) {
  let kare = null;
  const ortam = {
    isSecureContext: guvenli,
    navigator: { mediaDevices: kamera ? { getUserMedia: kamera } : undefined },
    BarcodeDetector: algilayici,
    document: { hidden: false, addEventListener() {} },
    addEventListener() {},
    requestAnimationFrame(islev) { kare = islev; return 1; },
    cancelAnimationFrame() { kare = null; },
  };
  ortam.window = ortam;
  vm.runInNewContext(kod, ortam);
  return { ortam, sonrakiKare: () => kare };
}

function arayuzOlustur() {
  const durum = { textContent: '' };
  const baslatDugmesi = { disabled: false, addEventListener() {} };
  const durdurDugmesi = { hidden: true, addEventListener() {} };
  const video = {
    hidden: true, readyState: 2, srcObject: null,
    async play() {}, pause() {},
  };
  return { durum, baslatDugmesi, durdurDugmesi, video };
}

test('Desteklenmeyen ortamda kamera kapalıdır, elle barkod girişi açıkça gösterilir', async () => {
  const { ortam } = ortamOlustur();
  const arayuz = arayuzOlustur();
  const tarayici = ortam.barkodTarayicisiKur({ ...arayuz, kodBulundu() {} });
  assert.equal(tarayici.destekleniyor(), false);
  assert.equal(arayuz.baslatDugmesi.disabled, true);
  assert.match(arayuz.durum.textContent, /elle girebilirsiniz/);
  await tarayici.baslat();
  assert.equal(arayuz.video.srcObject, null);
});

test('Sayısal barkod cihazda okunur ve kamera kaynağı kapanır', async () => {
  let kapatildi = false;
  let iletilenKod = '';
  let kameraIstekleri = 0;
  class BarkodAlgilayici {
    static async getSupportedFormats() { return ['ean_13', 'qr_code']; }
    async detect() { return [{ rawValue: '0123456789012' }]; }
  }
  const { ortam, sonrakiKare } = ortamOlustur({
    kamera: async () => {
      kameraIstekleri += 1;
      return { getTracks: () => [{ stop() { kapatildi = true; } }] };
    },
    algilayici: BarkodAlgilayici,
  });
  const arayuz = arayuzOlustur();
  const tarayici = ortam.barkodTarayicisiKur({
    ...arayuz, async kodBulundu(deger) { iletilenKod = deger; },
  });
  await tarayici.baslat();
  assert.equal(kameraIstekleri, 1);
  assert.equal(arayuz.video.hidden, false);
  await sonrakiKare()();
  assert.equal(iletilenKod, '0123456789012');
  assert.equal(kapatildi, true);
  assert.equal(arayuz.video.srcObject, null);
  assert.equal(arayuz.durdurDugmesi.hidden, true);
});

test('İzin beklerken durdurulan tarama geç gelen kamerayı da kapatır', async () => {
  let izinVer;
  let kamerayaBaslandi;
  const kameraBekle = new Promise(coz => { kamerayaBaslandi = coz; });
  let kapatildi = false;
  class BarkodAlgilayici {
    static async getSupportedFormats() { return ['ean_8']; }
    async detect() { return []; }
  }
  const { ortam } = ortamOlustur({
    kamera: () => {
      kamerayaBaslandi();
      return new Promise(coz => { izinVer = coz; });
    },
    algilayici: BarkodAlgilayici,
  });
  const arayuz = arayuzOlustur();
  const tarayici = ortam.barkodTarayicisiKur({ ...arayuz, kodBulundu() {} });
  const baslatma = tarayici.baslat();
  await kameraBekle;
  tarayici.durdur();
  izinVer({ getTracks: () => [{ stop() { kapatildi = true; } }] });
  await baslatma;
  assert.equal(kapatildi, true);
  assert.equal(arayuz.video.srcObject, null);
});

test('Kamera izni reddedildiğinde elle giriş önerilir', async () => {
  class BarkodAlgilayici {
    static async getSupportedFormats() { return ['ean_13']; }
  }
  const { ortam } = ortamOlustur({
    kamera: async () => {
      const hata = new Error('Kullanıcı reddetti');
      hata.name = 'NotAllowedError';
      throw hata;
    },
    algilayici: BarkodAlgilayici,
  });
  const arayuz = arayuzOlustur();
  const tarayici = ortam.barkodTarayicisiKur({ ...arayuz, kodBulundu() {} });
  await tarayici.baslat();
  assert.match(arayuz.durum.textContent, /Kamera izni verilmedi.*elle girebilirsiniz/);
  assert.equal(arayuz.video.srcObject, null);
  assert.equal(arayuz.durdurDugmesi.hidden, true);
});
