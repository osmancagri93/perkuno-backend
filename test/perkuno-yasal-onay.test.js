const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

process.env.SUPABASE_URL ||= 'https://ornek.supabase.co';
process.env.SUPABASE_ANON_KEY ||= 'yerel-anahtar';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'yerel-servis-anahtari';

const { supabaseAdmin } = require('../src/config/supabase');
const authRouter = require('../src/routes/auth');
const { authenticate } = require('../src/middleware/auth');
const { yasalOnayAyarlari, tumBelgelerIsaretliMi, kullaniciOnayDurumu } =
  require('../src/domain/legal-consent');

const userId = '11111111-1111-4111-8111-111111111111';
const consent = { user_agreement: true, privacy_policy: true, kvkk_notice_read: true };

function etkinlestir(t) {
  const onceki = ['PERKUNO_CONSENT_ENFORCED', 'PERKUNO_LEGAL_VERSION',
    'PERKUNO_CONSENT_EFFECTIVE_AT', 'PERKUNO_USER_AGREEMENT_SHA256',
    'PERKUNO_PRIVACY_POLICY_SHA256', 'PERKUNO_KVKK_NOTICE_SHA256']
    .map(alan => [alan, process.env[alan]]);
  process.env.PERKUNO_CONSENT_ENFORCED = '1';
  process.env.PERKUNO_LEGAL_VERSION = '2026-12-03-test';
  process.env.PERKUNO_CONSENT_EFFECTIVE_AT = '2026-12-03T00:00:00Z';
  process.env.PERKUNO_USER_AGREEMENT_SHA256 = 'a'.repeat(64);
  process.env.PERKUNO_PRIVACY_POLICY_SHA256 = 'b'.repeat(64);
  process.env.PERKUNO_KVKK_NOTICE_SHA256 = 'c'.repeat(64);
  t.after(() => {
    for (const [alan, deger] of onceki) {
      if (deger === undefined) delete process.env[alan];
      else process.env[alan] = deger;
    }
  });
}

async function denemeSunucusu(t) {
  const uygulama = express();
  uygulama.use(express.json());
  uygulama.use('/api/auth', authRouter);
  uygulama.get('/api/private', authenticate, (_req, res) => res.json({ ok: true }));
  const sunucu = uygulama.listen(0, '127.0.0.1');
  await new Promise(tamam => sunucu.once('listening', tamam));
  t.after(() => new Promise(tamam => sunucu.close(tamam)));
  return `http://127.0.0.1:${sunucu.address().port}`;
}

function veritabaniTaklidi(t, { profile = null, consentRows = [], failConsent = false } = {}) {
  const islemler = [];
  let profil = profile;
  const kayitlar = [...consentRows];
  t.mock.method(supabaseAdmin.auth, 'getUser', async () => ({
    data: { user: { id: userId, email: 'test@example.com',
      created_at: '2026-12-03T01:00:00Z',
      app_metadata: { provider: 'google' }, user_metadata: { name: 'Test User' } } },
    error: null,
  }));
  t.mock.method(supabaseAdmin, 'from', tablo => {
    let kip = 'select';
    let veri = null;
    const sorgu = {
      select: () => sorgu,
      eq: () => sorgu,
      in: () => sorgu,
      order: () => sorgu,
      limit: () => sorgu,
      maybeSingle: async () => ({ data: tablo === 'profiles' ? profil : null,
        error: null }),
      single: async () => ({ data: tablo === 'profiles' ? profil : null,
        error: tablo === 'profiles' && !profil ? { code: 'PGRST116' } : null }),
      insert: value => {
        kip = 'insert'; veri = value;
        islemler.push(`insert:${tablo}`);
        if (tablo === 'profiles') profil = { ...value, aktif_mi: true };
        return sorgu;
      },
      upsert: value => {
        kip = 'upsert'; veri = value;
        islemler.push(`upsert:${tablo}`);
        if (tablo === 'perkuno_legal_acceptances' && !failConsent) {
          for (const satir of value) {
            if (!kayitlar.some(k => k.document_key === satir.document_key)) {
              kayitlar.push({ ...satir, acknowledged_at: '2026-12-03T01:30:00Z' });
            }
          }
        }
        return sorgu;
      },
      then: (basari, hata) => {
        const sonuc = tablo === 'perkuno_legal_acceptances'
          ? kip === 'upsert'
            ? { data: veri, error: failConsent ? { message: 'missing table' } : null }
            : { data: kayitlar, error: null }
          : tablo === 'roles' ? { data: [{ id: 7, role_name: 'price_user' }], error: null }
            : tablo === 'user_roles' ? { data: [], error: null }
            : { data: [], error: null };
        return Promise.resolve(sonuc).then(basari, hata);
      },
    };
    return sorgu;
  });
  return { islemler, kayitlar, get profile() { return profil; } };
}

test('yasal onay kapalıyken üç kutu zorunlu olmaz; açıkken yalnız true kabul edilir', t => {
  const onceki = process.env.PERKUNO_CONSENT_ENFORCED;
  delete process.env.PERKUNO_CONSENT_ENFORCED;
  assert.equal(yasalOnayAyarlari().enabled, false);
  if (onceki === undefined) delete process.env.PERKUNO_CONSENT_ENFORCED;
  else process.env.PERKUNO_CONSENT_ENFORCED = onceki;
  etkinlestir(t);
  assert.equal(yasalOnayAyarlari().configured, true);
  delete process.env.PERKUNO_KVKK_NOTICE_SHA256;
  assert.equal(yasalOnayAyarlari().configured, false);
  process.env.PERKUNO_KVKK_NOTICE_SHA256 = 'c'.repeat(64);
  assert.equal(tumBelgelerIsaretliMi(consent), true);
  assert.equal(tumBelgelerIsaretliMi({ ...consent, kvkk_notice_read: 'true' }), false);
});

test('Google ilk girişinde API 428 döner; onay kaydı sonrası profil açılır', async t => {
  etkinlestir(t);
  const db = veritabaniTaklidi(t);
  const adres = await denemeSunucusu(t);
  const baslik = { Authorization: 'Bearer deneme' };
  const ilk = await fetch(`${adres}/api/auth/me`, { headers: baslik });
  assert.equal(ilk.status, 428);
  assert.equal((await ilk.json()).code, 'CONSENT_REQUIRED');
  assert.equal(db.profile, null);
  assert.equal((await fetch(`${adres}/api/private`, { headers: baslik })).status, 428);
  const eksik = await fetch(`${adres}/api/auth/consent`, {
    method: 'POST', headers: { ...baslik, 'Content-Type': 'application/json' },
    body: JSON.stringify({ consent: { ...consent, kvkk_notice_read: false } }),
  });
  assert.equal(eksik.status, 422);
  assert.equal(db.kayitlar.length, 0);
  const onay = await fetch(`${adres}/api/auth/consent`, {
    method: 'POST', headers: { ...baslik, 'Content-Type': 'application/json' },
    body: JSON.stringify({ consent }),
  });
  assert.equal(onay.status, 201);
  assert.equal(db.kayitlar.length, 3);
  assert.equal(db.kayitlar.find(k => k.document_key === 'kvkk_notice')
    .acknowledgment_kind, 'read_acknowledgment');
  const ikinci = await fetch(`${adres}/api/auth/me`, { headers: baslik });
  assert.equal(ikinci.status, 200);
  assert.equal(db.profile.id, userId);
  assert.equal((await fetch(`${adres}/api/private`, { headers: baslik })).status, 200);
});

test('onay yazma hatası Google erişimini açmaz', async t => {
  etkinlestir(t);
  const db = veritabaniTaklidi(t, { failConsent: true });
  const adres = await denemeSunucusu(t);
  const baslik = { Authorization: 'Bearer deneme', 'Content-Type': 'application/json' };
  const yanit = await fetch(`${adres}/api/auth/consent`, {
    method: 'POST', headers: baslik, body: JSON.stringify({ consent }),
  });
  assert.equal(yanit.status, 503);
  assert.equal(db.kayitlar.length, 0);
  assert.equal((await fetch(`${adres}/api/auth/me`, { headers: baslik })).status, 428);
  assert.equal(db.profile, null);
});

test('kayıt üç onayı zorunlu tutar ve kayıtları profilden önce yazar', async t => {
  etkinlestir(t);
  const db = veritabaniTaklidi(t);
  let olusturma = 0;
  t.mock.method(supabaseAdmin.auth.admin, 'createUser', async () => {
    olusturma++;
    return { data: { user: { id: userId } }, error: null };
  });
  const adres = await denemeSunucusu(t);
  const temel = { email: 'test@example.com', password: '12345678', ad: 'Test',
    soyad: 'User', panel: 'price' };
  const gonder = body => fetch(`${adres}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const eksik = await gonder(temel);
  assert.equal(eksik.status, 422);
  assert.equal(olusturma, 0);
  const sonuc = await gonder({ ...temel, consent });
  assert.equal(sonuc.status, 201);
  assert.equal(olusturma, 1);
  assert.equal(db.kayitlar.length, 3);
  assert.ok(db.islemler.indexOf('upsert:perkuno_legal_acceptances') <
    db.islemler.indexOf('insert:profiles'));
});

test('eski profili olan hesap korunur; eski Google hesabının ilk girişi onay ister', async t => {
  etkinlestir(t);
  const eskiKullanici = { id: userId, created_at: '2026-12-01T00:00:00Z' };
  veritabaniTaklidi(t, { profile: { id: userId } });
  const mevcut = await kullaniciOnayDurumu(supabaseAdmin, eskiKullanici);
  assert.equal(mevcut.required, false);
  assert.equal(mevcut.legacy, true);
  t.mock.restoreAll();
  veritabaniTaklidi(t);
  const ilkGiris = await kullaniciOnayDurumu(supabaseAdmin, eskiKullanici);
  assert.equal(ilkGiris.required, true);
});

