const crypto = require('node:crypto');
const sharp = require('sharp');

async function fotografiHazirla(dosya) {
  if (!dosya || !['image/jpeg', 'image/png', 'image/webp'].includes(dosya.mimetype)) return null;
  try {
    const meta = await sharp(dosya.buffer, { limitInputPixels: 20_000_000, failOn: 'error' }).metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format) || !meta.width || !meta.height ||
        (meta.pages || 1) !== 1 || meta.width > 8000 || meta.height > 8000) return null;
    const cikti = await sharp(dosya.buffer, { limitInputPixels: 20_000_000, failOn: 'error' })
      .rotate().resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 }).toBuffer();
    if (!cikti.length || cikti.length > 3 * 1024 * 1024) return null;
    return { veri: cikti, ozet: crypto.createHash('sha256').update(cikti).digest('hex') };
  } catch { return null; }
}

module.exports = { fotografiHazirla };
