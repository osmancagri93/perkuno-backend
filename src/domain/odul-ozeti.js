'use strict';

const SAYFA_BOYUTU = 500;

function paraKurus(deger) {
  const sayi = Number(deger ?? 0);
  if (!Number.isFinite(sayi)) throw new TypeError('Geçersiz ödül tutarı.');
  const kurus = Math.round(sayi * 100);
  if (!Number.isSafeInteger(kurus)) throw new RangeError('Ödül tutarı güvenli aralığın dışında.');
  return kurus;
}

function guvenliEkle(toplam, eklenecek) {
  const sonuc = toplam + eklenecek;
  if (!Number.isSafeInteger(sonuc)) throw new RangeError('Ödül toplamı güvenli aralığın dışında.');
  return sonuc;
}

function odulOzetiniOlustur() {
  return {
    odenenKurus: 0,
    odenmeyenKurus: 0,
    onaylananKurus: 0,
    incelemedeKurus: 0,
    kredi: 0,
    onaylananAdet: 0,
    incelemedeAdet: 0,
    toplamAdet: 0,
  };
}

function oduluOzetle(ozet, odul) {
  const kurus = paraKurus(odul.amount);
  const kredi = Number(odul.credit ?? 0);
  if (!Number.isSafeInteger(kredi)) throw new TypeError('Geçersiz ödül kredisi.');
  ozet.toplamAdet = guvenliEkle(ozet.toplamAdet, 1);

  if (odul.status === 'pending') {
    ozet.incelemedeKurus = guvenliEkle(ozet.incelemedeKurus, kurus);
    ozet.odenmeyenKurus = guvenliEkle(ozet.odenmeyenKurus, kurus);
    ozet.incelemedeAdet = guvenliEkle(ozet.incelemedeAdet, 1);
  } else if (odul.status === 'approved' || odul.status === 'paid') {
    ozet.onaylananKurus = guvenliEkle(ozet.onaylananKurus, kurus);
    ozet.onaylananAdet = guvenliEkle(ozet.onaylananAdet, 1);
    ozet.kredi = guvenliEkle(ozet.kredi, kredi);
    if (odul.status === 'paid') ozet.odenenKurus = guvenliEkle(ozet.odenenKurus, kurus);
    else ozet.odenmeyenKurus = guvenliEkle(ozet.odenmeyenKurus, kurus);
  }
  return ozet;
}

function ozetYanitiniOlustur(ozet) {
  return {
    complete: true,
    total_earned: ozet.odenenKurus / 100,
    pending_amount: ozet.odenmeyenKurus / 100,
    approved_amount: ozet.onaylananKurus / 100,
    review_amount: ozet.incelemedeKurus / 100,
    approved_count: ozet.onaylananAdet,
    review_count: ozet.incelemedeAdet,
    total_credit: ozet.kredi,
    total_rewards: ozet.toplamAdet,
  };
}

// Kimlik sıralı tarama, PostgREST satır tavanı sayfa boyutundan küçük olsa da sürer.
async function odulOzetiniGetir(veritabani, kullaniciKimligi) {
  const ozet = odulOzetiniOlustur();
  let sonKimlik = 0;
  let beklenenAdet = null;
  for (;;) {
    let sorgu = veritabani.from('rewards')
      .select('id,amount,credit,status', sonKimlik ? undefined : { count: 'exact' })
      .eq('user_id', kullaniciKimligi)
      .order('id', { ascending: true })
      .limit(SAYFA_BOYUTU);
    if (sonKimlik) sorgu = sorgu.gt('id', sonKimlik);
    const { data, error, count } = await sorgu;
    if (error) throw error;
    if (!Array.isArray(data)) throw new TypeError('Ödül verisi beklenen biçimde değil.');
    if (beklenenAdet === null) {
      if (!Number.isSafeInteger(count) || count < 0) throw new TypeError('Ödül sayısı alınamadı.');
      beklenenAdet = count;
    }
    if (!data.length) {
      if (ozet.toplamAdet < beklenenAdet) throw new TypeError('Ödül özeti kısmi döndü.');
      return ozetYanitiniOlustur(ozet);
    }
    for (const odul of data) {
      const kimlik = Number(odul.id);
      if (!Number.isSafeInteger(kimlik) || kimlik <= sonKimlik) {
        throw new TypeError('Ödül sıralaması güvenilir değil.');
      }
      oduluOzetle(ozet, odul);
      sonKimlik = kimlik;
    }
  }
}

module.exports = { odulOzetiniGetir, oduluOzetle, odulOzetiniOlustur, ozetYanitiniOlustur };
