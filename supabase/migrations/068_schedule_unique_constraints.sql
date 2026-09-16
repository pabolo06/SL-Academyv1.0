-- Recria os índices únicos de escala que a migration 009 declarou mas o banco
-- nunca teve.
--
-- A 009 criou `schedules` com UNIQUE(hospital_id, week_start) e `schedule_slots`
-- com UNIQUE(schedule_id, doctor_id, slot_date, shift). Nenhum dos dois existe em
-- produção: as duas tabelas têm apenas PRIMARY KEY e FOREIGN KEYs. É a mesma
-- divergência migration↔banco já observada em `lessons`.
--
-- Duas consequências, uma nova e uma antiga:
--
--   1. bulk_create_schedule_slots_atomic (migration 067) usa ON CONFLICT nas duas
--      chaves. Sem os índices, a função falha na primeira execução com
--      42P10 "there is no unique or exclusion constraint matching the ON CONFLICT
--      specification" — ou seja, montar a escala em lote e copiar período dariam
--      500 na primeira tentativa do gestor.
--
--   2. _create_schedule_slot (api/routes/schedule.py) captura "duplicate key" para
--      tratar recriação como idempotente. Esse erro nunca pôde ocorrer, então a
--      idempotência jamais funcionou e nada impedia escalar o mesmo médico duas
--      vezes no mesmo dia e turno.
--
-- Verificado antes de escrever esta migration: 26 escalas e 441 plantões, zero
-- duplicatas nas duas chaves. A criação dos índices não precisa de limpeza prévia.
--
-- Índices comuns (não CONCURRENTLY) de propósito: as tabelas são pequenas, o
-- bloqueio é desprezível, e o Supabase CLI roda a migration em transação, onde
-- CONCURRENTLY não é permitido.

-- ============================================================================
-- schedules: uma escala por hospital e semana
-- ============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS schedules_hospital_week_unique
    ON public.schedules (hospital_id, week_start);

COMMENT ON INDEX public.schedules_hospital_week_unique IS
    'Uma escala por hospital/semana. Suporta o ON CONFLICT (hospital_id, week_start)
     de bulk_create_schedule_slots_atomic e o get-or-create por semana das rotas.';

-- ============================================================================
-- schedule_slots: um médico por escala, dia e turno
-- ============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS schedule_slots_unique_assignment
    ON public.schedule_slots (schedule_id, doctor_id, slot_date, shift);

COMMENT ON INDEX public.schedule_slots_unique_assignment IS
    'Impede o mesmo médico duas vezes no mesmo dia e turno da mesma escala.
     É o que torna a criação de plantão idempotente: tanto o ON CONFLICT do lote
     quanto o tratamento de "duplicate key" em _create_schedule_slot dependem dele.
     Médico em turnos diferentes do mesmo dia continua permitido — a chave inclui
     o turno.';
