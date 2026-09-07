import { createBrowserClient } from '@supabase/ssr'
import type { Database } from '@/types/supabase'
import type { SupabaseClient } from '@supabase/supabase-js'

export const isSupabaseConfigured = () =>
  !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

// True singleton — createBrowserClient must only be called once per page load.
// Multiple instances share the same IndexedDB lock name and steal each other's lock.
let _client: SupabaseClient<Database> | null = null

export function createSupabaseClient(): SupabaseClient<Database> {
  if (_client) return _client
  _client = createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      // A sessão real do app é o cookie httpOnly emitido pelo backend. Persistir
      // aqui gravaria access/refresh token do Supabase num cookie legível por
      // JavaScript (sb-<ref>-auth-token) — credencial válida exposta a XSS e
      // enviada em toda requisição do domínio.
      //
      // O único fluxo que abre sessão Supabase no navegador é o aceite de
      // convite (verifyOtp -> updateUser da senha), que acontece inteiro em uma
      // carga de página; em memória basta. Realtime e o resto do app usam a
      // anon key sob RLS e nunca dependeram desta sessão.
      auth: { persistSession: false },
    }
  )
  return _client
}

export const supabase = createSupabaseClient()
