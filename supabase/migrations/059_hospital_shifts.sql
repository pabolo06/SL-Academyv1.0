-- Turnos configuráveis por hospital.
--
-- Até aqui os turnos eram três literais fixos ('morning' | 'afternoon' | 'night')
-- repetidos no backend e no frontend com horários divergentes entre si. Esta
-- tabela passa a ser a fonte única de verdade: o gestor define label, horário,
-- cor e ordem, e a escala inteira (grid do gestor, agenda do médico e a regra de
-- 11h de descanso das trocas) passa a ler daqui.
--
-- schedule_slots.shift continua guardando a KEY do turno em texto — não há FK.
-- Isso preserva o UNIQUE(schedule_id, doctor_id, slot_date, shift) da 009 e a
-- RPC approve_shift_swap_atomic da 021 sem backfill. Em troca, a integridade é
-- imposta na aplicação: turnos são desativados por soft-delete, nunca apagados
-- enquanto houver plantão apontando para eles.

-- ============================================================================
-- TABELA
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.hospital_shifts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    label TEXT NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    color TEXT NOT NULL DEFAULT 'amber',
    position INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    deleted_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT hospital_shifts_label_not_blank CHECK (length(trim(label)) > 0),
    -- A key é gravada em schedule_slots.shift, então precisa ser um slug estável
    -- e livre de espaços/acentos.
    CONSTRAINT hospital_shifts_key_slug CHECK (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    -- Espelha as chaves de SHIFT_COLORS em frontend/components/KanbanBoard.tsx.
    CONSTRAINT hospital_shifts_color_check CHECK (
        color IN ('amber', 'blue', 'violet', 'emerald', 'rose', 'cyan')
    ),
    -- end_time < start_time é válido e significa "cruza a meia-noite"
    -- (ex.: noite 22:00→06:00). O que não faz sentido é duração zero.
    CONSTRAINT hospital_shifts_distinct_bounds CHECK (start_time <> end_time)
);

-- Uma key ativa por hospital. Turnos soft-deleted saem do índice, então a mesma
-- key pode ser recriada depois de desativada.
CREATE UNIQUE INDEX IF NOT EXISTS hospital_shifts_hospital_key_unique
    ON public.hospital_shifts (hospital_id, key)
    WHERE deleted_at IS NULL;

-- Ordem de exibição das linhas do grid — substitui o _CANONICAL_SHIFT_ORDER
-- hardcoded em backend/api/routes/schedule.py.
CREATE INDEX IF NOT EXISTS idx_hospital_shifts_hospital_position
    ON public.hospital_shifts (hospital_id, position)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS hospital_shifts_updated_at ON public.hospital_shifts;
CREATE TRIGGER hospital_shifts_updated_at
    BEFORE UPDATE
    ON public.hospital_shifts
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

COMMENT ON TABLE public.hospital_shifts IS
    'Turnos configuráveis por hospital. hospital_shifts.key é o valor gravado em
     schedule_slots.shift (relação por texto, sem FK, para preservar o UNIQUE da
     migration 009 e a RPC approve_shift_swap_atomic da 021).';
COMMENT ON COLUMN public.hospital_shifts.key IS
    'Slug estável referenciado por schedule_slots.shift. Imutável após a criação.';
COMMENT ON COLUMN public.hospital_shifts.end_time IS
    'Quando end_time < start_time o turno cruza a meia-noite (ex.: 22:00 → 06:00).';
COMMENT ON COLUMN public.hospital_shifts.position IS
    'Ordem das linhas no grid da escala e no desempate do próximo plantão.';

-- ============================================================================
-- SEED — os três turnos que hoje estão hardcoded
-- ============================================================================

-- Horários vindos de DEFAULT_SHIFTS (frontend/components/KanbanBoard.tsx): são os
-- que o gestor já enxerga hoje no grid. O backend usava outra faixa (07/13/19 em
-- services/shift_swap_service.py); a divergência é resolvida a favor do que já
-- está visível na tela, para que aplicar esta migration não mude a UI.
INSERT INTO public.hospital_shifts (hospital_id, key, label, start_time, end_time, color, position)
SELECT h.id, seed.key, seed.label, seed.start_time, seed.end_time, seed.color, seed.position
FROM public.hospitals h
CROSS JOIN (
    VALUES
        ('morning',   'Manhã', TIME '06:00', TIME '14:00', 'amber',  0),
        ('afternoon', 'Tarde', TIME '14:00', TIME '22:00', 'blue',   1),
        ('night',     'Noite', TIME '22:00', TIME '06:00', 'violet', 2)
) AS seed(key, label, start_time, end_time, color, position)
ON CONFLICT DO NOTHING;

-- Hospitais criados depois desta migration precisam nascer com os turnos padrão,
-- senão a aba de escala abre vazia e sem nenhuma linha onde alocar plantão.
CREATE OR REPLACE FUNCTION public.seed_default_hospital_shifts()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    INSERT INTO public.hospital_shifts
        (hospital_id, key, label, start_time, end_time, color, position)
    VALUES
        (NEW.id, 'morning',   'Manhã', TIME '06:00', TIME '14:00', 'amber',  0),
        (NEW.id, 'afternoon', 'Tarde', TIME '14:00', TIME '22:00', 'blue',   1),
        (NEW.id, 'night',     'Noite', TIME '22:00', TIME '06:00', 'violet', 2)
    ON CONFLICT DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS hospitals_seed_default_shifts ON public.hospitals;
CREATE TRIGGER hospitals_seed_default_shifts
    AFTER INSERT
    ON public.hospitals
    FOR EACH ROW
    EXECUTE FUNCTION public.seed_default_hospital_shifts();

-- ============================================================================
-- ROW LEVEL SECURITY
-- ============================================================================

ALTER TABLE public.hospital_shifts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hospital_shifts_select" ON public.hospital_shifts;
DROP POLICY IF EXISTS "hospital_shifts_insert" ON public.hospital_shifts;
DROP POLICY IF EXISTS "hospital_shifts_update" ON public.hospital_shifts;
DROP POLICY IF EXISTS "hospital_shifts_delete" ON public.hospital_shifts;

-- Médicos também leem: a agenda em /shifts precisa dos horários para renderizar.
CREATE POLICY "hospital_shifts_select"
    ON public.hospital_shifts FOR SELECT
    USING (hospital_id = (SELECT public.user_hospital_id()));

CREATE POLICY "hospital_shifts_insert"
    ON public.hospital_shifts FOR INSERT
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY "hospital_shifts_update"
    ON public.hospital_shifts FOR UPDATE
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    )
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY "hospital_shifts_delete"
    ON public.hospital_shifts FOR DELETE
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );
