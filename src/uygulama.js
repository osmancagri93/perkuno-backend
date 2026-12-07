require('dotenv').config();
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const kimlikRotalari = require('./routes/auth');
const fiyatRotalari = require('./routes/fiyat-kayitlari');
const fiyatKanitlariRotalari = require('./routes/fiyat-kanitlari');
const urunBasvurulariRotalari = require('./routes/urun-basvurulari');
const odulRotalari = require('./routes/rewards');
const magazaRotalari = require('./routes/stores');
const magazaYonetimiRotalari = require('./routes/magaza-yonetimi');
const gorevRotalari = require('./routes/gorevler');
const katalogRotalari = require('./routes/katalog');
const bildirimRotalari = require('./routes/bildirimler');
const { errorHandler } = require('./middleware/errorHandler');

function kokeneIzinVarMi(koken) {
  if (!koken) return true;
  if (process.env.NODE_ENV === 'development') {
    return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(koken);
  }
  return (process.env.ALLOWED_ORIGINS || '')
    .split(',').map(deger => deger.trim()).includes(koken);
}

function fiyatRotalariniOlustur() {
  const yonlendirici = express.Router();
  yonlendirici.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_GENERAL_MAX || 2000),
    standardHeaders: true,
    legacyHeaders: false,
    skip: istek => istek.method === 'OPTIONS',
    message: { error: 'Çok fazla istek gönderildi. Lütfen daha sonra tekrar deneyin.' },
  }));
  yonlendirici.use(express.json({ limit: '1mb' }));
  yonlendirici.use(express.urlencoded({ extended: true }));
  const hassasKimlikSiniri = rateLimit({
    windowMs: 15 * 60 * 1000, max: 30,
    standardHeaders: true, legacyHeaders: false,
    skip: istek => !['POST:/login', 'POST:/register', 'POST:/forgot-password'].includes(`${istek.method}:${istek.path}`),
  });
  yonlendirici.use('/auth', hassasKimlikSiniri, kimlikRotalari);
  yonlendirici.use('/prices', fiyatRotalari);
  yonlendirici.use('/prices', fiyatKanitlariRotalari);
  yonlendirici.use('/urun-basvurulari', urunBasvurulariRotalari);
  yonlendirici.use('/rewards', odulRotalari);
  yonlendirici.use('/stores', magazaRotalari);
  yonlendirici.use('/stores', magazaYonetimiRotalari);
  yonlendirici.use('/tasks', gorevRotalari);
  yonlendirici.use('/katalog', katalogRotalari);
  yonlendirici.use('/bildirimler', bildirimRotalari);
  yonlendirici.use((_istek, yanit) => yanit.status(404).json({ error: 'API adresi bulunamadı.' }));
  yonlendirici.use(errorHandler);
  return yonlendirici;
}

function uygulamaOlustur() {
  const uygulama = express();
  uygulama.set('trust proxy', 1);
  uygulama.use(helmet({ contentSecurityPolicy: false }));
  uygulama.use(cors({
    origin: (koken, devam) => kokeneIzinVarMi(koken)
      ? devam(null, true) : devam(new Error('CORS')),
    credentials: true,
  }));
  uygulama.get('/health', (_istek, yanit) => yanit.json({
    status: 'ok', panel: 'fiyat', local_test: process.env.LOCAL_PROFILE_TEST === '1',
    ts: new Date().toISOString(),
  }));
  uygulama.use('/api', fiyatRotalariniOlustur());

  if (process.env.NODE_ENV === 'development') {
    const panelDizini = path.join(__dirname, '..', '..', '2BS Fiyat Paneli');
    uygulama.use(express.static(panelDizini, { extensions: ['html'] }));
  }
  uygulama.use((_istek, yanit) => yanit.status(404).json({ error: 'Sayfa bulunamadı.' }));
  uygulama.use(errorHandler);
  return uygulama;
}

module.exports = { uygulamaOlustur, fiyatRotalariniOlustur, kokeneIzinVarMi };
