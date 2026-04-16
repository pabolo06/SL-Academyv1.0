import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
  },
});

// Não limpa o localStorage no SIGNED_OUT automático — o SDK do Supabase
// dispara esse evento quando o refresh do token falha (ex: aba inativa voltando).
// Limpar o localStorage tornaria impossível recuperar a sessão via refresh token.
// A limpeza explícita é feita apenas no logout manual (lib/auth.ts).

/**
 * Helper to check if Supabase is properly configured
 */
export const isSupabaseConfigured = () =>
  supabaseUrl !== '' && supabaseAnonKey !== '';
