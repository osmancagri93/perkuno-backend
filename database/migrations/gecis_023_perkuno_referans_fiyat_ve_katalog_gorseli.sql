-- Perkuno: mağaza kaynaklı referans fiyatları kullanıcı fiyat kayıtlarından ayırır.
-- Bu geçiş veri eklemez; mevcut örnek kayıtları otomatik olarak dönüştürmez.
BEGIN;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_published boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS product_source_url text,
  ADD COLUMN IF NOT EXISTS identity_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS identity_verified_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS image_url text,
  ADD COLUMN IF NOT EXISTS image_storage_path text,
  ADD COLUMN IF NOT EXISTS image_source_url text,
  ADD COLUMN IF NOT EXISTS image_rights text,
  ADD COLUMN IF NOT EXISTS image_rights_note varchar(300),
  ADD COLUMN IF NOT EXISTS image_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS image_verified_by uuid REFERENCES public.profiles(id);

ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_verified_image_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_verified_image_check CHECK (
    image_verified_at IS NULL OR (
      image_storage_path IS NOT NULL
      AND image_url ~* '^https://'
      AND image_rights IN ('owned', 'licensed', 'retailer_permission')
      AND image_rights_note IS NOT NULL
    )
  );

ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_published_identity_check;
CREATE OR REPLACE FUNCTION public.perkuno_gtin_gecerli_mi(kod text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE toplam integer := 0; sira integer;
BEGIN
  IF kod IS NULL OR kod = '' THEN RETURN true; END IF;
  IF kod !~ '^[0-9]{8,14}$' THEN RETURN false; END IF;
  FOR sira IN 1..length(kod)-1 LOOP
    toplam := toplam + substring(kod from length(kod)-sira for 1)::integer
      * CASE WHEN sira % 2 = 1 THEN 3 ELSE 1 END;
  END LOOP;
  RETURN (10 - toplam % 10) % 10 = right(kod, 1)::integer;
END;
$$;
ALTER TABLE public.products
  ADD CONSTRAINT products_published_identity_check CHECK (
    NOT is_published OR (
      length(btrim(name)) >= 2 AND length(btrim(brand)) >= 1
      AND length(btrim(unit_size)) >= 1
      AND category_id IS NOT NULL
      AND product_source_url ~* '^https://[^ ]+$'
      AND identity_verified_at IS NOT NULL
      AND public.perkuno_gtin_gecerli_mi(barcode)
    )
  );

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('perkuno-katalog-gorselleri', 'perkuno-katalog-gorselleri', true,
  3145728, ARRAY['image/webp'])
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.retailer_reference_prices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id integer NOT NULL REFERENCES public.products(id),
  store_id uuid NOT NULL REFERENCES public.stores(id),
  region_id integer REFERENCES public.regions(id),
  location_scope text NOT NULL CHECK (location_scope IN ('unlocated_web', 'region')),
  price numeric(10,2) NOT NULL CHECK (price > 0 AND price <= 100000),
  currency varchar(3) NOT NULL DEFAULT 'TRY' CHECK (currency = 'TRY'),
  observed_on date NOT NULL,
  valid_until date NOT NULL,
  source_type text NOT NULL CHECK (source_type IN
    ('retailer_site', 'retailer_app', 'retailer_catalog')),
  source_url text NOT NULL CHECK (source_url ~* '^https://[^ ]+$'),
  source_note varchar(200),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT retailer_reference_prices_validity_check CHECK (
    valid_until >= observed_on
    AND valid_until <= observed_on +
      CASE WHEN source_type = 'retailer_catalog' THEN 30 ELSE 7 END),
  CONSTRAINT retailer_reference_prices_scope_check CHECK (
    (location_scope = 'unlocated_web' AND region_id IS NULL)
    OR (location_scope = 'region' AND region_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS retailer_reference_prices_current_idx
  ON public.retailer_reference_prices
    (location_scope, region_id, product_id, store_id, observed_on DESC, created_at DESC, id DESC)
  WHERE is_active;
CREATE UNIQUE INDEX IF NOT EXISTS retailer_reference_prices_unique_observation_idx
  ON public.retailer_reference_prices
    (product_id, store_id, COALESCE(region_id, 0), observed_on, source_url);

ALTER TABLE public.retailer_reference_prices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.retailer_reference_prices FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.retailer_reference_prices TO service_role;

CREATE OR REPLACE VIEW public.perakende_referans_son_fiyat_v1 AS
SELECT DISTINCT ON (r.product_id, r.store_id, COALESCE(r.region_id, 0))
  r.id, r.product_id, r.store_id, r.region_id, r.location_scope, r.price, r.currency,
  r.observed_on, r.valid_until, r.source_type, r.source_url, r.source_note,
  m.store_name, b.bolge_adi, b.sehir, b.ilce
FROM public.retailer_reference_prices r
JOIN public.products u ON u.id = r.product_id
JOIN public.stores m ON m.id = r.store_id
LEFT JOIN public.regions b ON b.id = r.region_id
WHERE r.is_active AND u.is_published AND m.status = 'active'
  AND r.observed_on <= (now() AT TIME ZONE 'Europe/Istanbul')::date
  AND r.valid_until >= (now() AT TIME ZONE 'Europe/Istanbul')::date
ORDER BY r.product_id, r.store_id, COALESCE(r.region_id, 0),
  r.observed_on DESC, r.created_at DESC, r.id DESC;
REVOKE ALL ON public.perakende_referans_son_fiyat_v1 FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.perakende_referans_son_fiyat_v1 TO service_role;

COMMIT;
