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
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  )
  return _client
}

export const supabase = createSupabaseClient()
