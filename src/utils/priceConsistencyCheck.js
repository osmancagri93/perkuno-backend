/**
 * Fiyat Aykırılık Kontrolü
 *
 * Yeni girilen fiyatı, aynı ürün + mağaza + bölge için
 * son 30 günde girilmiş onaylı fiyatlarla karşılaştırır.
 * İstatistiksel aykırılık tespiti için IQR (çeyrekler arası aralık) kullanır.
 */
const { supabaseAdmin } = require('../config/supabase');

/**
 * Ortalama ve standart sapmayı hesaplar.
 */
function stats(values) {
  if (!values.length) return { mean: null, std: null, q1: null, q3: null, iqr: null };

  const sorted = [...values].sort((a, b) => a - b);
  const mean   = values.reduce((s, v) => s + v, 0) / values.length;
  const std    = Math.sqrt(values.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / values.length);

  const q1  = sorted[Math.floor(sorted.length * 0.25)];
  const q3  = sorted[Math.floor(sorted.length * 0.75)];
  const iqr = q3 - q1;

  return { mean, std, q1, q3, iqr };
}

/**
 * Fiyat aykırılığı kontrolü yapar.
 *
 * @param {Object} params
 * @param {number} params.product_id
 * @param {string} params.store_id
 * @param {number} params.region_id
 * @param {number} params.fiyat
 * @returns {{ isOutlier: boolean, score: number, reason?: string }}
 */
async function checkPriceOutlier({ product_id, store_id, region_id, fiyat }) {
  // Son 30 günde aynı ürün + mağaza için onaylı fiyatlar
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  let q = supabaseAdmin
    .from('price_entries')
    .select('fiyat')
    .eq('product_id', product_id)
    .eq('status', 'approved')
    .gte('entry_date', thirtyDaysAgo.toISOString().slice(0, 10));

  // Mağaza veya bölge bazlı daha dar filtre
  if (store_id)  q = q.eq('store_id', store_id);
  if (region_id) q = q.eq('region_id', region_id);

  const { data, error } = await q;

  if (error) throw new Error('Fiyat geçmişi doğrulanamadı.');
  if (!data || data.length < 3) {
    // Yeterli referans veri yok - normal kabul et
    return { isOutlier: false, score: 90 };
  }

  const historicalPrices = data.map(e => Number(e.fiyat));
  const { mean, std, q1, q3, iqr } = stats(historicalPrices);

  // IQR yöntemi: Q1 - 1.5*IQR ile Q3 + 1.5*IQR dışındaki değerler aykırı
  const lowerBound = q1 - 1.5 * iqr;
  const upperBound = q3 + 1.5 * iqr;

  const isOutlier = fiyat < lowerBound || fiyat > upperBound;

  let score = 100;
  if (isOutlier) {
    // Ortalamadan ne kadar uzakta olduğuna göre skor düşür
    const deviation = std > 0 ? Math.abs(fiyat - mean) / std : 0;
    score = Math.max(0, Math.round(100 - deviation * 20));
  }

  return {
    isOutlier,
    score,
    reason: isOutlier
      ? `Beklenen aralık: ${lowerBound.toFixed(2)} - ${upperBound.toFixed(2)} TL, girilen: ${fiyat} TL`
      : undefined,
    reference: { mean: mean?.toFixed(2), std: std?.toFixed(2), sample_size: data.length },
  };
}

module.exports = { checkPriceOutlier };
