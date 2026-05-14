-- 025: Fix security WARNs from Supabase linter
-- Covers: function_search_path_mutable, anon_security_definer_function_executable,
--         authenticated_security_definer_function_executable, rls_policy_always_true

-- ── 1. Fix mutable search_path on all flagged functions (schema injection hardening) ──

ALTER FUNCTION public.update_updated_at_column()
  SET search_path = public, pg_catalog;

ALTER FUNCTION public.handle_new_user()
  SET search_path = public, pg_catalog;

ALTER FUNCTION public.user_hospital_id()
  SET search_path = public, pg_catalog;

ALTER FUNCTION public.user_role()
  SET search_path = public, pg_catalog;

ALTER FUNCTION public.is_manager()
  SET search_path = public, pg_catalog;

ALTER FUNCTION public.prevent_audit_delete()
  SET search_path = public, pg_catalog;

ALTER FUNCTION public.approve_shift_swap_atomic(uuid, uuid, uuid)
  SET search_path = public, pg_catalog;

ALTER FUNCTION public.cancel_shift_swap_atomic(uuid, uuid, uuid)
  SET search_path = public, pg_catalog;

ALTER FUNCTION public.auto_approve_shift_swap_atomic(uuid, uuid, uuid, uuid, text, jsonb)
  SET search_path = public, pg_catalog;

ALTER FUNCTION public.match_lessons(vector, uuid, double precision, integer)
  SET search_path = public, pg_catalog;

-- ── 2. Revoke EXECUTE from anon on SECURITY DEFINER functions ────────────────
-- These functions are internal helpers (used by RLS policies or triggers).
-- Anonymous callers have no legitimate reason to invoke them via /rest/v1/rpc.

REVOKE EXECUTE ON FUNCTION public.user_hospital_id()  FROM anon;
REVOKE EXECUTE ON FUNCTION public.user_role()          FROM anon;
REVOKE EXECUTE ON FUNCTION public.is_manager()         FROM anon;

-- match_lessons is a legitimate authenticated RPC (CDSS feature); only block anon.
REVOKE EXECUTE ON FUNCTION public.match_lessons(vector, uuid, double precision, integer) FROM anon;

-- handle_new_user is a trigger function — no role should call it directly via RPC.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM authenticated;

-- ── 3. Drop always-true INSERT policy on audit_logs ──────────────────────────
-- The backend writes audit logs using the service_role key, which bypasses RLS
-- automatically. An unrestricted WITH CHECK (true) INSERT policy is equivalent
-- to no security and triggers the rls_policy_always_true lint rule.

DROP POLICY IF EXISTS "System can insert audit logs" ON public.audit_logs;
