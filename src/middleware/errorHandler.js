// Merkezi hata yönetimi
function errorHandler(err, req, res, _next) {
  console.error('[2BS Error]', err.message || err);

  // CORS hatası
  if (err.message && err.message.includes('CORS')) {
    return res.status(403).json({ error: err.message });
  }

  // Validation hataları (express-validator tarafından fırlatılanlar)
  if (err.type === 'validation') {
    return res.status(422).json({ error: err.message, details: err.details });
  }

  // Beklenmedik hatalar - iç detayları açığa çıkarma
  const status = err.status || err.statusCode || 500;
  const message = status < 500 ? err.message : 'Sunucu hatası oluştu.';
  res.status(status).json({ error: message });
}

module.exports = { errorHandler };
