-- Perkuno yasal belge kabul ve okundu kayıtları.
-- Bu geçiş etkinleştirme yapmaz; uygulama ayrıca PERKUNO_CONSENT_ENFORCED=1,
-- PERKUNO_LEGAL_VERSION, PERKUNO_CONSENT_EFFECTIVE_AT ve yayımlanmış üç
-- metnin SHA-256 değeri (PERKUNO_USER_AGREEMENT_SHA256,
-- PERKUNO_PRIVACY_POLICY_SHA256, PERKUNO_KVKK_NOTICE_SHA256) gerektirir.
-- Mevcut public tablo RLS politikaları bu geçişte değiştirilmez. Doğrudan
-- Supabase REST erişimi, canlı politika denetimi tamamlanmadan tam engelli
-- sayılmamalıdır.
CREATE TABLE IF NOT EXISTS public.perkuno_legal_acceptances (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  document_key text NOT NULL CHECK (document_key IN
    ('user_agreement', 'privacy_policy', 'kvkk_notice')),
  document_version text NOT NULL CHECK (length(document_version) BETWEEN 1 AND 80),
  document_sha256 char(64) NOT NULL CHECK (document_sha256 ~ '^[0-9a-f]{64}$'),
  acknowledgment_kind text NOT NULL CHECK (acknowledgment_kind IN
    ('acceptance', 'read_acknowledgment')),
  source text NOT NULL CHECK (source IN
    ('registration', 'oauth_first_login', 'authenticated_login')),
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT perkuno_legal_acceptances_kind_check CHECK (
    (document_key = 'kvkk_notice' AND acknowledgment_kind = 'read_acknowledgment') OR
    (document_key IN ('user_agreement', 'privacy_policy') AND
      acknowledgment_kind = 'acceptance')
  ),
  CONSTRAINT perkuno_legal_acceptances_unique UNIQUE
    (user_id, document_key, document_version, document_sha256)
);

CREATE INDEX IF NOT EXISTS perkuno_legal_acceptances_user_version_idx
  ON public.perkuno_legal_acceptances (user_id, document_version);

ALTER TABLE public.perkuno_legal_acceptances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.perkuno_legal_acceptances FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.perkuno_legal_acceptances TO service_role;

COMMENT ON TABLE public.perkuno_legal_acceptances IS
  'Perkuno belge sürümüne bağlı sunucu zaman damgalı kullanıcı kabul/okundu kayıtları.';
