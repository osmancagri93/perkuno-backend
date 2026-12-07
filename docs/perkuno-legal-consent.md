# Perkuno yasal belge kapısı

Bu kod varsayılan olarak kapalıdır. 3 Aralık 2026 tarihinde sağlanan DOCX dosyaları taslaktır; köşeli parantezli alanlar tamamlanıp yayımlanan metinler kesinleşmeden kapıyı açmayın.

## Etkinleştirme

1. Kullanıcı Sözleşmesi, Gizlilik Politikası ve KVKK Aydınlatma Metni için üç ayrı, sürümlü HTML sayfası yayımlayın. O sürümün baytlarını arşivleyin.
2. `database/migrations/gecis_024_perkuno_yasal_belge_kayitlari.sql` geçişini canlı Supabase veritabanına uygulayın.
3. Canlı Supabase RLS politikalarını ve `anon`/`authenticated` doğrudan REST yetkilerini denetleyin. Bu sürüm API rotalarını kapatır; doğrudan Supabase tablo erişimini tek başına kapatmaz.
4. Yayındaki üç HTML metninin SHA-256 değerlerini ayrı ayrı hesaplayın ve aşağıdaki ayarları aynı sürüm için belirleyin:

   - `PERKUNO_CONSENT_ENFORCED=1`
   - `PERKUNO_LEGAL_VERSION=<yayın sürümü>`
   - `PERKUNO_CONSENT_EFFECTIVE_AT=<etkinleşme zamanı ISO UTC, örn. 2026-12-03T12:00:00Z>`
   - `PERKUNO_USER_AGREEMENT_SHA256=<64 haneli SHA-256>`
   - `PERKUNO_PRIVACY_POLICY_SHA256=<64 haneli SHA-256>`
   - `PERKUNO_KVKK_NOTICE_SHA256=<64 haneli SHA-256>`

   Eksik veya geçersiz ayar varsa `/auth/consent-config` `configured:false` döner; kayıt ve korunan API istekleri açılmaz.

## API sözleşmesi

`GET /auth/consent-config` herkese açıktır ve `{ enabled, configured, consent_version }` döner. Kayıtta ve ilk Google oturumunda istemci üç kutunun yalnız `true` değerlerini şu gövdeyle gönderir:

```json
{"consent":{"user_agreement":true,"privacy_policy":true,"kvkk_notice_read":true}}
```

E-posta kaydı için `POST /auth/register` aynı gövdeyi diğer kayıt alanlarıyla alır. İlk Google oturumu için `POST /auth/consent` Bearer token ister. `GET /auth/consent-status` mevcut durumu gösterir. Onay gerekliyse korunan Perkuno API rotaları ve `/auth/me` HTTP 428 `CONSENT_REQUIRED` döner; `/auth/consent`, `/auth/consent-status` ve çıkış bunun dışındadır. Supabase Auth hesabı eski olsa bile Perkuno profili hiç oluşmamışsa ilk giriş onay ister. Etkinleşmeden önce Perkuno profili olan kullanıcılar geçmişe dönük zorlanmaz.

Tablo her belge için kullanıcı kimliği, sunucu zaman damgası, sürüm, SHA-256, kaynak ve kabul/okundu türünü ayrı kaydeder. KVKK aydınlatması `read_acknowledgment` olarak tutulur; açık rıza veya pazarlama izni olarak işlenmez.
