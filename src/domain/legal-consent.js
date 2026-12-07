const BELGELER = [
  { key: 'user_agreement', kind: 'acceptance', hashEnv: 'PERKUNO_USER_AGREEMENT_SHA256' },
  { key: 'privacy_policy', kind: 'acceptance', hashEnv: 'PERKUNO_PRIVACY_POLICY_SHA256' },
  { key: 'kvkk_notice', kind: 'read_acknowledgment', hashEnv: 'PERKUNO_KVKK_NOTICE_SHA256' },
];

function yasalOnayAyarlari() {
  const enabled = process.env.PERKUNO_CONSENT_ENFORCED === '1';
  if (!enabled) return { enabled: false, configured: true, consent_version: null };
  const consent_version = String(process.env.PERKUNO_LEGAL_VERSION || '').trim();
  const effective_at = String(process.env.PERKUNO_CONSENT_EFFECTIVE_AT || '').trim();
  const digests = Object.fromEntries(BELGELER.map(belge => [belge.key,
    String(process.env[belge.hashEnv] || '').trim().toLowerCase()]));
  const etkinTarih = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(effective_at)
    ? Date.parse(effective_at) : NaN;
  const configured = Boolean(consent_version && consent_version.length <= 80 &&
    Number.isFinite(etkinTarih) &&
    Object.values(digests).every(hash => /^[0-9a-f]{64}$/.test(hash)));
  return { enabled, configured, consent_version: configured ? consent_version : null,
    effective_at: configured ? effective_at : null, effective_ms: etkinTarih,
    digests: configured ? digests : null };
}

function tumBelgelerIsaretliMi(deger) {
  return deger && typeof deger === 'object' && !Array.isArray(deger) &&
    deger.user_agreement === true && deger.privacy_policy === true &&
    deger.kvkk_notice_read === true;
}

function onayGerekliYaniti(ayarlar) {
  return { code: 'CONSENT_REQUIRED',
    error: 'Devam etmek için kullanıcı sözleşmesini ve gizlilik politikasını kabul edip KVKK aydınlatma metnini okuduğunuzu belirtin.',
    consent_version: ayarlar.consent_version };
}

async function kayitlariOku(veritabani, userId, ayarlar) {
  const { data, error } = await veritabani.from('perkuno_legal_acceptances')
    .select('document_key,document_sha256,acknowledged_at')
    .eq('user_id', userId).eq('document_version', ayarlar.consent_version);
  if (error) throw error;
  const kayitlar = (data || []).filter(kayit =>
    kayit.document_sha256 === ayarlar.digests[kayit.document_key]);
  const mevcut = new Set(kayitlar.map(kayit => kayit.document_key));
  const eksik = BELGELER.filter(belge => !mevcut.has(belge.key)).map(belge => belge.key);
  const tarihler = kayitlar.map(kayit => Date.parse(kayit.acknowledged_at))
    .filter(Number.isFinite);
  return { required: eksik.length > 0, missing: eksik,
    accepted_at: eksik.length || !tarihler.length ? null
      : new Date(Math.max(...tarihler)).toISOString() };
}

async function kullaniciOnayDurumu(veritabani, kullanici, ayarlar = yasalOnayAyarlari()) {
  if (!ayarlar.enabled) return { enabled: false, required: false,
    consent_version: null, accepted_at: null };
  if (!ayarlar.configured) throw new Error('Perkuno yasal belge ayarları eksik.');
  const olusturulma = Date.parse(kullanici.created_at);
  if (Number.isFinite(olusturulma) && olusturulma < ayarlar.effective_ms) {
    const { data: profil, error } = await veritabani.from('profiles')
      .select('id').eq('id', kullanici.id).maybeSingle();
    if (error) throw error;
    if (profil) return { enabled: true, required: false,
      consent_version: ayarlar.consent_version, accepted_at: null, legacy: true };
  }
  const durum = await kayitlariOku(veritabani, kullanici.id, ayarlar);
  return { enabled: true, consent_version: ayarlar.consent_version, ...durum };
}

async function onaylariKaydet(veritabani, userId, ayarlar, source) {
  const kayitlar = BELGELER.map(belge => ({
    user_id: userId, document_key: belge.key,
    document_version: ayarlar.consent_version,
    document_sha256: ayarlar.digests[belge.key],
    acknowledgment_kind: belge.kind, source,
  }));
  const { error } = await veritabani.from('perkuno_legal_acceptances')
    .upsert(kayitlar, {
      onConflict: 'user_id,document_key,document_version,document_sha256',
      ignoreDuplicates: true,
    });
  if (error) throw error;
  return kayitlariOku(veritabani, userId, ayarlar);
}

module.exports = { BELGELER, yasalOnayAyarlari, tumBelgelerIsaretliMi,
  onayGerekliYaniti, kullaniciOnayDurumu, onaylariKaydet };
