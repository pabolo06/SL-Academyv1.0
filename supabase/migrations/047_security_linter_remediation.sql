-- Resolve Supabase security linter findings without weakening RLS or triggers.
-- Internal SECURITY DEFINER helpers live outside the exposed `public` API schema.

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

-- These helpers are referenced by existing RLS policies. Moving a function
-- preserves dependencies by OID, while the public SECURITY INVOKER wrappers
-- below preserve the existing SQL API names for future policies.
ALTER FUNCTION public.user_hospital_id() SET SCHEMA private;
ALTER FUNCTION public.user_role() SET SCHEMA private;
ALTER FUNCTION public.is_manager() SET SCHEMA private;
ALTER FUNCTION public.doctor_has_active_campaign_assignment(UUID) SET SCHEMA private;

REVOKE ALL ON FUNCTION private.user_hospital_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.user_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.is_manager() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.doctor_has_active_campaign_assignment(UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION private.user_hospital_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_manager() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.doctor_has_active_campaign_assignment(UUID)
    TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.user_hospital_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, private
AS $$
    SELECT private.user_hospital_id();
$$;

CREATE OR REPLACE FUNCTION public.user_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, private
AS $$
    SELECT private.user_role();
$$;

CREATE OR REPLACE FUNCTION public.is_manager()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, private
AS $$
    SELECT private.is_manager();
$$;

CREATE OR REPLACE FUNCTION public.doctor_has_active_campaign_assignment(
    p_campaign_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, private
AS $$
    SELECT private.doctor_has_active_campaign_assignment(p_campaign_id);
$$;

REVOKE ALL ON FUNCTION public.user_hospital_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_manager() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.doctor_has_active_campaign_assignment(UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.user_hospital_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_manager() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.doctor_has_active_campaign_assignment(UUID)
    TO authenticated, service_role;

-- Trigger functions are invoked by PostgreSQL, not through PostgREST RPC.
-- They must never be executable by anon or authenticated application roles.
REVOKE ALL ON FUNCTION public.ensure_single_primary_assignment() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_final_shift_swap_status_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_manager_role_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_profile_privilege_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_doctor_team_assignment_tenant() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_doubt_managerial_review_tenant() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_educational_intervention_tenant() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_hospital_sector_tenant() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_hospital_team_tenant() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_schedule_slot_tenant() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_shift_swap_request_tenant() FROM PUBLIC;

-- CDSS calls this RPC only from the trusted backend service-role client.
REVOKE ALL ON FUNCTION public.match_lessons(public.vector, UUID, double precision, integer)
    FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.match_lessons(public.vector, UUID, double precision, integer)
    FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_lessons(public.vector, UUID, double precision, integer)
    TO service_role;

-- Keep pgvector out of the API-exposed public schema. Moving the extension
-- updates existing dependent column and function types automatically.
CREATE SCHEMA IF NOT EXISTS extensions;
ALTER EXTENSION vector SET SCHEMA extensions;

ALTER FUNCTION public.match_lessons(extensions.vector, UUID, double precision, integer)
    SET search_path = public, extensions, pg_catalog;

-- Public buckets serve objects by URL; this broad SELECT policy is only needed
-- for listing and exposed every video object to every authenticated user.
DROP POLICY IF EXISTS "videos_select_authenticated" ON storage.objects;
