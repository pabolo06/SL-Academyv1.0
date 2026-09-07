-- 063: Revogar EXECUTE do papel PUBLIC em seed_default_hospital_shifts
-- Mesmo motivo da migration 026: o grant padrão do PostgreSQL é
-- GRANT EXECUTE TO PUBLIC, e anon/authenticated herdam dele. A 059 criou a
-- função sem revogar, então o linter aponta
-- anon_security_definer_function_executable.
--
-- É uma trigger function (RETURNS trigger), disparada por hospitals; o trigger
-- continua funcionando porque a engine não checa EXECUTE do papel chamador.

REVOKE EXECUTE ON FUNCTION public.seed_default_hospital_shifts() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.seed_default_hospital_shifts() FROM anon, authenticated;

-- As funções public.*_pa_* também aparecem no linter como executáveis por
-- authenticated. Isso é intencional e NÃO deve ser revogado: o backend as chama
-- via RPC com o token do usuário (papel authenticated) e cada uma valida
-- auth.uid(), public.user_hospital_id() e public.is_manager() no próprio corpo.
