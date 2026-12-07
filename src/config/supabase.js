// Supabase istemcisi - tüm route'lar bu modülü kullanır
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl            = process.env.SUPABASE_URL;
const supabaseAnonKey        = process.env.SUPABASE_ANON_KEY;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey) {
  throw new Error('SUPABASE_URL, SUPABASE_ANON_KEY ve SUPABASE_SERVICE_ROLE_KEY ortam değişkenleri gerekli.');
}

// Kullanıcı işlemleri için anonim istemci (RLS politikaları geçerli)
const createAuthClient = () => createClient(supabaseUrl, supabaseAnonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const supabase = createAuthClient();

// Admin işlemleri için servis rol istemcisi (RLS bypass - sadece backend'de kullan)
const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: { persistSession: false },
});

module.exports = { supabase, supabaseAdmin, createAuthClient };
