-- 026: Revogar EXECUTE do papel PUBLIC em funções SECURITY DEFINER
-- O REVOKE FROM anon na migration 025 não bastou porque o grant padrão
-- do PostgreSQL é GRANT EXECUTE TO PUBLIC, e anon herda desse papel.
-- A solução correta é REVOKE FROM PUBLIC e re-grant explícito para authenticated.

-- ── handle_new_user ───────────────────────────────────────────────────────────
-- Trigger function: não deve ser chamável por nenhum papel via RPC.
-- O trigger continua funcionando — triggers são invocados pela engine,
-- não pelo papel do usuário.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC;

-- ── Funções helper usadas em políticas RLS ────────────────────────────────────
-- authenticated precisa de EXECUTE para que a avaliação de RLS funcione.
-- anon não tem acesso útil a essas funções (retornam NULL para usuários não autenticados).

REVOKE EXECUTE ON FUNCTION public.user_hospital_id() FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.user_hospital_id() TO authenticated;

REVOKE EXECUTE ON FUNCTION public.user_role() FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.user_role() TO authenticated;

REVOKE EXECUTE ON FUNCTION public.is_manager() FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.is_manager() TO authenticated;

-- ── match_lessons ─────────────────────────────────────────────────────────────
-- Chamada legítima pelo CDSS via RPC autenticado; bloquear acesso anônimo.
REVOKE EXECUTE ON FUNCTION public.match_lessons(vector, uuid, double precision, integer) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.match_lessons(vector, uuid, double precision, integer) TO authenticated;
