-- OSLO-23 (S1): o perfil deixa de nascer a partir dos metadados do cadastro.
--
-- handle_new_user() copiava role, hospital_id e is_focal_point de
-- raw_user_meta_data, que quem se cadastra controla. Com o cadastro publico
-- ligado, qualquer pessoa podia virar gestor de qualquer hospital.
--
-- O unico caminho legitimo de criar usuario e o convite do gestor
-- (POST /api/admin/users/invite), que grava o perfil pelo backend com o
-- hospital do gestor autenticado. Por isso a funcao passa a nao fazer nada.
-- O gatilho on_auth_user_created continua existindo (nao alteramos o schema
-- auth). Usuario criado fora do convite fica sem perfil e o login o recusa.
--
-- CREATE OR REPLACE preserva os grants (EXECUTE so para postgres e
-- service_role, migrations 025/026). O search_path e repetido porque o
-- CREATE OR REPLACE redefine as clausulas SET.
--
-- Volta atras: recriar o corpo de 003_triggers.sql numa migration nova,
-- mantendo SET search_path = public, pg_catalog.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.handle_new_user() IS
    'Sem efeito desde OSLO-23: o perfil e criado somente pelo backend no convite, nunca a partir dos metadados do cadastro';
