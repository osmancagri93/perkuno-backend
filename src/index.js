require('dotenv').config();
const { uygulamaOlustur } = require('./uygulama');

const port = Number(process.env.PORT || 3003);
const sunucu = uygulamaOlustur().listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log(`2BS Fiyat Backend ${port} portunda çalışıyor`);
});

module.exports = sunucu;
