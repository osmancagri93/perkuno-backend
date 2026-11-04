-- ============================================================
-- 2BS Platform - Supabase PostgreSQL Şema
-- Oluşturma tarihi: 2026-04-29
-- YALNIZCA sıfırdan kurulan boş veritabanı içindir.
-- Mevcut 2BS ortak Supabase projesinde çalıştırmayın; numaralı geçişleri kullanın.
-- ============================================================

-- ==========================
-- UZANTILAR
-- ==========================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ==========================
-- 1. ROL SİSTEMİ
-- ==========================

CREATE TABLE roles (
  id   SERIAL PRIMARY KEY,
  role_name VARCHAR(50) UNIQUE NOT NULL
  -- survey_user | price_user | store_owner | admin | verifier
);

INSERT INTO roles (role_name) VALUES
  ('survey_user'),
  ('price_user'),
  ('store_owner'),
  ('admin'),
  ('verifier');

-- ==========================
-- 2. KULLANICI PROFİLİ
-- (Supabase Auth, auth.users tablosunu yönetir;
--  burası ek profil bilgilerini tutar.)
-- ==========================

CREATE TABLE profiles (
  id            UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  ad            VARCHAR(100),
  soyad         VARCHAR(100),
  telefon       VARCHAR(20),
  sehir         VARCHAR(100),
  dogum_tarihi  DATE,
  cinsiyet      VARCHAR(20),   -- erkek | kadın | belirtmek istemiyorum
  medeni_durum  VARCHAR(30),   -- bekar | evli | dul | ayrılmış
  cocuk_sayisi  SMALLINT DEFAULT 0,
  egitim_durumu VARCHAR(50),
  meslek        VARCHAR(100),
  aktif_mi      BOOLEAN DEFAULT TRUE,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE user_roles (
  id      SERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role_id INT  NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  UNIQUE (user_id, role_id)
);

-- ==========================
-- 3. BÖLGE SİSTEMİ
-- ==========================

CREATE TABLE regions (
  id          SERIAL PRIMARY KEY,
  ulke        VARCHAR(100) DEFAULT 'Türkiye',
  sehir       VARCHAR(100) NOT NULL,
  ilce        VARCHAR(100),
  bolge_adi   VARCHAR(150) -- Örn: "İstanbul Avrupa / Beşiktaş"
);

-- Başlangıç bölge verisi (temel iller)
INSERT INTO regions (sehir, ilce, bolge_adi) VALUES
  ('İstanbul', 'Beşiktaş',   'İstanbul Avrupa / Beşiktaş'),
  ('İstanbul', 'Şişli',      'İstanbul Avrupa / Şişli'),
  ('İstanbul', 'Kadıköy',    'İstanbul Anadolu / Kadıköy'),
  ('İstanbul', 'Üsküdar',    'İstanbul Anadolu / Üsküdar'),
  ('İstanbul', 'Fatih',      'İstanbul Avrupa / Fatih'),
  ('Ankara',   'Çankaya',    'Ankara Merkez / Çankaya'),
  ('Ankara',   'Keçiören',   'Ankara / Keçiören'),
  ('Ankara',   'Mamak',      'Ankara / Mamak'),
  ('İzmir',    'Konak',      'İzmir Merkez / Konak'),
  ('İzmir',    'Karşıyaka',  'İzmir / Karşıyaka'),
  ('Bursa',    'Osmangazi',  'Bursa / Osmangazi'),
  ('Antalya',  'Muratpaşa',  'Antalya / Muratpaşa');

-- ==========================
-- 4. MAĞAZA SİSTEMİ
-- ==========================

CREATE TABLE subscription_plans (
  id            SERIAL PRIMARY KEY,
  name          VARCHAR(50) UNIQUE NOT NULL, -- Basic | Premium
  monthly_price NUMERIC(10,2) NOT NULL DEFAULT 0,
  features_json JSONB,
  is_active     BOOLEAN DEFAULT TRUE
);

INSERT INTO subscription_plans (name, monthly_price, features_json) VALUES
  ('Basic', 0, '{"price_view":true,"market_overview":false,"competitor_analysis":false,"analytics_advanced":false}'),
  ('Premium', 499, '{"price_view":true,"market_overview":true,"competitor_analysis":true,"analytics_advanced":true}');

CREATE TABLE stores (
  id                   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  store_name           VARCHAR(200) NOT NULL,
  owner_user_id        UUID REFERENCES profiles(id) ON DELETE SET NULL,
  sektor               VARCHAR(100),
  sehir                VARCHAR(100),
  telefon              VARCHAR(20),
  email                VARCHAR(255),
  subscription_plan_id INT REFERENCES subscription_plans(id) DEFAULT 1,
  status               VARCHAR(20) DEFAULT 'active', -- active | suspended | pending
  created_at           TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE store_branches (
  id         SERIAL PRIMARY KEY,
  store_id   UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  sube_adi   VARCHAR(200),
  sehir      VARCHAR(100),
  ilce       VARCHAR(100),
  region_id  INT REFERENCES regions(id),
  adres      TEXT
);

CREATE TABLE store_subscriptions (
  id         SERIAL PRIMARY KEY,
  store_id   UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  plan_id    INT  NOT NULL REFERENCES subscription_plans(id),
  status     VARCHAR(20) DEFAULT 'active', -- active | cancelled | expired
  started_at TIMESTAMPTZ DEFAULT NOW(),
  renews_at  TIMESTAMPTZ
);

CREATE TABLE invoices (
  id              SERIAL PRIMARY KEY,
  store_id        UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  subscription_id INT  REFERENCES store_subscriptions(id),
  amount          NUMERIC(10,2) NOT NULL,
  currency        VARCHAR(10) DEFAULT 'TRY',
  invoice_date    TIMESTAMPTZ DEFAULT NOW(),
  status          VARCHAR(20) DEFAULT 'pending', -- paid | pending | failed
  invoice_url     TEXT
);

-- ==========================
-- 5. ÜRÜN SİSTEMİ
-- ==========================

CREATE TABLE product_categories (
  id        SERIAL PRIMARY KEY,
  name      VARCHAR(100) NOT NULL,
  parent_id INT REFERENCES product_categories(id)
);

INSERT INTO product_categories (name) VALUES
  ('Gıda'),
  ('İçecek'),
  ('Temizlik'),
  ('Kişisel Bakım'),
  ('Elektronik'),
  ('Giyim'),
  ('Ev & Yaşam');

CREATE TABLE products (
  id                  SERIAL PRIMARY KEY,
  name                VARCHAR(255) NOT NULL,
  brand               VARCHAR(100),
  barcode             VARCHAR(50),
  category_id         INT REFERENCES product_categories(id),
  unit_size           VARCHAR(50),     -- 1L, 500g, 750ml, adet
  global_product_code VARCHAR(100),
  created_at          TIMESTAMPTZ DEFAULT NOW()
);

-- ==========================
-- 6. FİYAT GİRİŞİ
-- ==========================

CREATE TABLE price_entries (
  id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id            UUID NOT NULL REFERENCES profiles(id),
  store_id           UUID REFERENCES stores(id),
  branch_id          INT  REFERENCES store_branches(id),
  region_id          INT  REFERENCES regions(id),
  product_id         INT  REFERENCES products(id),
  urun_adi_serbest   VARCHAR(255),  -- Ürün kayıtlı değilse serbest metin
  marka_serbest      VARCHAR(100),
  fiyat              NUMERIC(10,2) NOT NULL,
  para_birimi        VARCHAR(10) DEFAULT 'TRY',
  entry_date         DATE DEFAULT CURRENT_DATE,
  not_field          TEXT,
  image_url          TEXT,
  status             VARCHAR(20) DEFAULT 'pending',
  -- pending | approved | rejected | needs_review
  rejection_reason   TEXT,
  verification_score SMALLINT,  -- 0-100
  created_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE price_entry_reviews (
  id               SERIAL PRIMARY KEY,
  price_entry_id   UUID NOT NULL REFERENCES price_entries(id) ON DELETE CASCADE,
  reviewer_user_id UUID REFERENCES profiles(id),
  decision         VARCHAR(20) NOT NULL, -- approved | rejected | needs_revision
  not_field        TEXT,
  reviewed_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ==========================
-- 7. ÖDÜL SİSTEMİ
-- ==========================

CREATE TABLE rewards (
  id          SERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES profiles(id),
  source_type VARCHAR(30) NOT NULL, -- survey | price_entry | bonus | task
  source_id   TEXT,                 -- ilgili kaydın id'si (UUID veya INT olabilir)
  amount      NUMERIC(10,2) DEFAULT 0,    -- TL tutarı
  credit      INT DEFAULT 0,             -- puan/kredi
  status      VARCHAR(20) DEFAULT 'pending',
  -- pending | approved | paid | cancelled
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ==========================
-- 8. GÖREV VE OYUNLAŞTIRMA
-- ==========================

CREATE TABLE tasks (
  id            SERIAL PRIMARY KEY,
  title         VARCHAR(200) NOT NULL,
  description   TEXT,
  task_type     VARCHAR(50) NOT NULL,
  -- daily_price_count | store_diversity | accuracy_rate | survey_count
  target_value  NUMERIC(10,2),
  reward_amount NUMERIC(10,2) DEFAULT 0,
  reward_credit INT DEFAULT 0,
  is_active     BOOLEAN DEFAULT TRUE,
  resets_daily  BOOLEAN DEFAULT TRUE
);

INSERT INTO tasks (title, description, task_type, target_value, reward_amount, reward_credit) VALUES
  ('Günlük 10 Fiyat Gir',     'Bugün en az 10 ürün fiyatı gir.',                'daily_price_count',  10,  5.00,  50),
  ('3 Farklı Mağazada Giriş', 'Bugün 3 farklı mağazada fiyat girişi yap.',      'store_diversity',     3,  8.00,  80),
  ('Doğruluk %90 Üstü Tut',  'Bu haftaki doğruluk oranını %90 üstünde tut.',   'accuracy_rate',      90, 20.00, 200),
  ('İlk Anketini Tamamla',    'Hesabını açtıktan sonra ilk anketi tamamla.',    'survey_count',        1, 10.00, 100);

CREATE TABLE user_tasks (
  id            SERIAL PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES profiles(id),
  task_id       INT  NOT NULL REFERENCES tasks(id),
  current_value NUMERIC(10,2) DEFAULT 0,
  target_value  NUMERIC(10,2),
  status        VARCHAR(20) DEFAULT 'active', -- active | completed | claimed
  started_at    TIMESTAMPTZ DEFAULT NOW(),
  completed_at  TIMESTAMPTZ
);

CREATE TABLE gamification_events (
  id          SERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES profiles(id),
  event_type  VARCHAR(50) NOT NULL,
  -- price_added | task_completed | bonus_unlocked | survey_completed
  related_id  TEXT,
  points      INT DEFAULT 0,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ==========================
-- 9. ANKET SİSTEMİ
-- ==========================

CREATE TABLE surveys (
  id                  SERIAL PRIMARY KEY,
  title               VARCHAR(300) NOT NULL,
  description         TEXT,
  company_id          UUID REFERENCES stores(id),  -- anketi yayınlayan şirket
  reward_amount       NUMERIC(10,2) DEFAULT 0,
  estimated_minutes   SMALLINT,
  category            VARCHAR(100),
  status              VARCHAR(20) DEFAULT 'draft', -- draft | published | closed
  target_city         VARCHAR(100),
  target_age_min      SMALLINT,
  target_age_max      SMALLINT,
  target_gender       VARCHAR(20),  -- hepsi | erkek | kadın
  max_responses       INT,
  current_responses   INT DEFAULT 0,
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  published_at        TIMESTAMPTZ,
  closed_at           TIMESTAMPTZ
);

CREATE TABLE survey_questions (
  id             SERIAL PRIMARY KEY,
  survey_id      INT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  question_text  TEXT NOT NULL,
  question_type  VARCHAR(30) NOT NULL,
  -- single_choice | multiple_choice | text | number | scale | date | boolean
  order_no       SMALLINT NOT NULL,
  is_required    BOOLEAN DEFAULT TRUE,
  validation_key VARCHAR(50),
  -- marital_status | children_count | age | city | gender | education | income
  hint_text      TEXT
);

CREATE TABLE survey_options (
  id           SERIAL PRIMARY KEY,
  question_id  INT NOT NULL REFERENCES survey_questions(id) ON DELETE CASCADE,
  option_text  VARCHAR(255) NOT NULL,
  option_value VARCHAR(100)
);

CREATE TABLE survey_responses (
  id                SERIAL PRIMARY KEY,
  survey_id         INT  NOT NULL REFERENCES surveys(id),
  user_id           UUID NOT NULL REFERENCES profiles(id),
  started_at        TIMESTAMPTZ DEFAULT NOW(),
  completed_at      TIMESTAMPTZ,
  status            VARCHAR(20) DEFAULT 'in_progress',
  -- in_progress | pending_review | approved | rejected
  earned_amount     NUMERIC(10,2) DEFAULT 0,
  consistency_score SMALLINT,  -- 0-100
  time_spent_sec    INT,
  UNIQUE (survey_id, user_id)  -- bir kullanıcı anketi bir kez doldurabilir
);

CREATE TABLE survey_answers (
  id            SERIAL PRIMARY KEY,
  response_id   INT NOT NULL REFERENCES survey_responses(id) ON DELETE CASCADE,
  question_id   INT NOT NULL REFERENCES survey_questions(id),
  answer_value  VARCHAR(500),   -- seçenek değeri veya sayısal/tarih değer
  answer_text   TEXT            -- serbest metin cevabı
);

CREATE TABLE survey_consistency_rules (
  id             SERIAL PRIMARY KEY,
  survey_id      INT  REFERENCES surveys(id) ON DELETE CASCADE,
  -- NULL ise global kural
  rule_name      VARCHAR(100) NOT NULL,
  condition_json JSONB NOT NULL,
  -- {"if":{"validation_key":"marital_status","equals":"bekar"},
  --  "then_invalid_if":{"validation_key":"children_count","greater_than":0}}
  severity       VARCHAR(10) DEFAULT 'medium', -- low | medium | high
  message        TEXT
);

-- Temel global tutarlılık kuralları
INSERT INTO survey_consistency_rules (survey_id, rule_name, condition_json, severity, message) VALUES
  (NULL, 'bekar_cocuk_yoktur',
   '{"if":{"validation_key":"marital_status","equals":"bekar"},"then_invalid_if":{"validation_key":"children_count","greater_than":0}}',
   'high',
   'Medeni durum "bekar" iken çocuk sayısı 0''dan büyük olamaz.'),
  (NULL, 'yas_deneyim_uyumu',
   '{"if":{"validation_key":"age","less_than":25},"then_invalid_if":{"validation_key":"work_experience_years","greater_than":10}}',
   'medium',
   'Yaşla uyumsuz iş deneyimi girişi tespit edildi.'),
  (NULL, 'hizli_tamamlama',
   '{"if":{"validation_key":"time_spent_sec","less_than":30},"then_invalid_if":{"validation_key":"question_count","greater_than":5}}',
   'medium',
   '5 sorudan fazla anketi 30 saniyeden kısa sürede tamamladı.');

-- ==========================
-- 10. MAĞAZA ANALİZ TABLOLARI
-- ==========================

CREATE TABLE store_product_watchlist (
  id           SERIAL PRIMARY KEY,
  store_id     UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_id   INT  NOT NULL REFERENCES products(id),
  target_price NUMERIC(10,2),
  is_active    BOOLEAN DEFAULT TRUE,
  UNIQUE (store_id, product_id)
);

CREATE TABLE market_price_snapshots (
  id           SERIAL PRIMARY KEY,
  product_id   INT  NOT NULL REFERENCES products(id),
  region_id    INT  REFERENCES regions(id),
  store_id     UUID REFERENCES stores(id),
  avg_price    NUMERIC(10,2),
  min_price    NUMERIC(10,2),
  max_price    NUMERIC(10,2),
  entry_count  INT DEFAULT 0,
  snapshot_date DATE DEFAULT CURRENT_DATE
);

CREATE TABLE competitor_groups (
  id         SERIAL PRIMARY KEY,
  store_id   UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  group_name VARCHAR(150) NOT NULL
);

CREATE TABLE competitor_group_stores (
  id                   SERIAL PRIMARY KEY,
  competitor_group_id  INT  NOT NULL REFERENCES competitor_groups(id) ON DELETE CASCADE,
  competitor_store_id  UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE
);

-- ==========================
-- 11. ADMİN / DENETİM TABLOLARI
-- ==========================

CREATE TABLE admin_actions (
  id               SERIAL PRIMARY KEY,
  admin_user_id    UUID NOT NULL REFERENCES profiles(id),
  action_type      VARCHAR(100) NOT NULL,
  -- approve_price | reject_price | approve_survey | ban_user | change_plan ...
  entity_type      VARCHAR(50),  -- price_entry | survey_response | user | store
  entity_id        TEXT,
  old_value_json   JSONB,
  new_value_json   JSONB,
  created_at       TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE verification_queue (
  id                  SERIAL PRIMARY KEY,
  item_type           VARCHAR(30) NOT NULL, -- survey_response | price_entry
  item_id             TEXT NOT NULL,
  priority            SMALLINT DEFAULT 5,   -- 1=yüksek, 10=düşük
  assigned_reviewer_id UUID REFERENCES profiles(id),
  status              VARCHAR(20) DEFAULT 'waiting',
  -- waiting | in_review | completed
  created_at          TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE review_flags (
  id          SERIAL PRIMARY KEY,
  item_type   VARCHAR(30) NOT NULL,  -- survey_response | price_entry
  item_id     TEXT NOT NULL,
  flag_type   VARCHAR(50) NOT NULL,
  -- inconsistent_answer | price_outlier | missing_photo | duplicate_entry
  -- fast_completion | all_same_answers | suspicious_pattern
  severity    VARCHAR(10) DEFAULT 'medium',
  message     TEXT,
  is_resolved BOOLEAN DEFAULT FALSE,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ==========================
-- 12. VERİMLİLİK İÇİN İNDEKSLER
-- ==========================

CREATE INDEX idx_price_entries_user        ON price_entries(user_id);
CREATE INDEX idx_price_entries_status      ON price_entries(status);
CREATE INDEX idx_price_entries_date        ON price_entries(entry_date);
CREATE INDEX idx_price_entries_product     ON price_entries(product_id);
CREATE INDEX idx_price_entries_store       ON price_entries(store_id);

CREATE INDEX idx_survey_responses_user     ON survey_responses(user_id);
CREATE INDEX idx_survey_responses_status   ON survey_responses(status);
CREATE INDEX idx_survey_answers_response   ON survey_answers(response_id);

CREATE INDEX idx_rewards_user              ON rewards(user_id);
CREATE INDEX idx_rewards_status            ON rewards(status);

CREATE INDEX idx_user_roles_user           ON user_roles(user_id);
CREATE INDEX idx_verification_queue_status ON verification_queue(status);
CREATE INDEX idx_review_flags_item         ON review_flags(item_type, item_id);

CREATE INDEX idx_market_snapshots_product  ON market_price_snapshots(product_id, snapshot_date);

-- ==========================
-- 13. ROW LEVEL SECURITY (RLS)
-- ==========================
-- Supabase'de her tablo için RLS etkinleştirilmelidir.
-- Temel politikalar aşağıdadır.

ALTER TABLE profiles             ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_roles           ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_entries        ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_entry_reviews  ENABLE ROW LEVEL SECURITY;
ALTER TABLE survey_responses     ENABLE ROW LEVEL SECURITY;
ALTER TABLE survey_answers       ENABLE ROW LEVEL SECURITY;
ALTER TABLE rewards              ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_tasks           ENABLE ROW LEVEL SECURITY;
ALTER TABLE gamification_events  ENABLE ROW LEVEL SECURITY;
ALTER TABLE stores               ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_actions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE verification_queue   ENABLE ROW LEVEL SECURITY;

-- Kullanıcı kendi profilini okuyabilir/güncelleyebilir
CREATE POLICY "Kullanici kendi profilini okur"
  ON profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Kullanici kendi profilini gunceller"
  ON profiles FOR UPDATE
  USING (auth.uid() = id);

-- Kullanıcı kendi fiyat girişlerini okuyabilir
CREATE POLICY "Kullanici kendi fiyat girisleri"
  ON price_entries FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Kullanici fiyat girisi yapabilir"
  ON price_entries FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Kullanıcı kendi anket cevaplarını okuyabilir
CREATE POLICY "Kullanici kendi anket cevaplari"
  ON survey_responses FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Kullanici anket cevaplayabilir"
  ON survey_responses FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Kullanıcı kendi ödüllerini okuyabilir
CREATE POLICY "Kullanici kendi odulleri"
  ON rewards FOR SELECT
  USING (auth.uid() = user_id);

-- Genel okuma (auth gerektiren tablolar - herkes kayıtlı kullanıcı görebilir)
CREATE POLICY "Kayitli kullanici anketleri gorebilir"
  ON surveys FOR SELECT
  TO authenticated
  USING (status = 'published');

CREATE POLICY "Kayitli kullanici urunleri gorebilir"
  ON products FOR SELECT
  TO authenticated
  USING (TRUE);

CREATE POLICY "Kayitli kullanici bolgeleri gorebilir"
  ON regions FOR SELECT
  TO authenticated
  USING (TRUE);

CREATE POLICY "Kayitli kullanici kategorileri gorebilir"
  ON product_categories FOR SELECT
  TO authenticated
  USING (TRUE);

-- ==========================
-- 14. OTOMATİK GÜNCELLEME TRİGGERLARI
-- ==========================

-- profiles.updated_at otomatik güncelle
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Anket yanıtlanınca current_responses artır
CREATE OR REPLACE FUNCTION increment_survey_responses()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status = 'approved' AND OLD.status != 'approved' THEN
    UPDATE surveys SET current_responses = current_responses + 1
    WHERE id = NEW.survey_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_survey_response_count
  AFTER UPDATE ON survey_responses
  FOR EACH ROW EXECUTE FUNCTION increment_survey_responses();
