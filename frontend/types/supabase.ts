// Auto-generated types from Supabase schema
// Run: npx supabase gen types typescript --project-id <ref> > types/supabase.ts
// TODO: Replace this placeholder with generated types

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: Record<string, unknown>
    Views: Record<string, unknown>
    Functions: Record<string, unknown>
    Enums: Record<string, unknown>
  }
}
