-- Encerrar um vínculo de equipe não pode ser barrado pela validação de tenant.
--
-- validate_doctor_team_assignment_tenant (migration 039, recriada na 047) roda em
-- BEFORE INSERT OR UPDATE e exige, para qualquer linha, que:
--   - a equipe esteja ativa e não deletada;
--   - o médico exista, seja 'doctor' e não esteja deletado.
--
-- A intenção é validar a CRIAÇÃO de um vínculo. Mas como também roda no UPDATE
-- sem olhar o que está mudando, ela torna impossível ENCERRAR um vínculo quando
-- a outra ponta já saiu de cena. Dois casos reais:
--
--   1. Médico soft-deleted com vínculo ainda aberto. A tela mostra "0 médicos
--      ativos" (a contagem ignora médicos excluídos), mas TeamService.delete_team
--      tenta fechar o vínculo remanescente, o trigger recusa com 23514, o
--      PostgREST devolve 400 e a exclusão da equipe estoura em 500. Foi
--      exatamente o "Request failed" visto na tela de Equipes.
--   2. Desativar a equipe e então encerrar os vínculos: o primeiro IF barra,
--      porque a equipe deixou de ser is_active.
--
-- Correção: sair antes da validação quando a linha resultante está encerrada.
-- Fechar um vínculo é sempre permitido; reabrir (ended_at voltando a NULL) e
-- criar continuam validados como antes.

CREATE OR REPLACE FUNCTION public.validate_doctor_team_assignment_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
    -- Vínculo encerrado é registro histórico: não se valida o presente de uma
    -- linha que já saiu do ar. Cobre tanto o encerramento quanto qualquer
    -- ajuste posterior numa linha já fechada.
    IF TG_OP = 'UPDATE' AND NEW.ended_at IS NOT NULL THEN
        RETURN NEW;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.hospital_teams ht
        WHERE ht.id = NEW.team_id
          AND ht.hospital_id = NEW.hospital_id
          AND ht.is_active = true
          AND ht.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'team_id must belong to an active team in the assignment hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.doctor_id
          AND p.hospital_id = NEW.hospital_id
          AND p.role = 'doctor'
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'doctor_id must be an active doctor in the assignment hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.assigned_by IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.assigned_by
          AND p.hospital_id = NEW.hospital_id
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'assigned_by must belong to the assignment hospital'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.validate_doctor_team_assignment_tenant() IS
    'Valida tenant/estado ao criar ou manter ativo um vínculo médico-equipe.
     Encerramento (ended_at NOT NULL) é isento: fechar vínculo de médico excluído
     ou de equipe desativada precisa continuar possível.';
