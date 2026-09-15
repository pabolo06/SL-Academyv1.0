-- Módulos dentro de trilhas.
--
-- Até aqui a hierarquia era trilha → aula, e a UI do gestor chamava a aula de
-- "Módulo". O gestor que quer agrupar quatro aulas ("desfibrilador", "maleta de
-- via aérea", "carrinho de emergência", "medicações do PA") dentro de um módulo
-- "Materiais" só enxergava um campo de vídeo e concluía que não era possível.
-- Esta migration cria o nível intermediário de verdade.
--
-- lessons.module_id é NULLABLE de propósito: aula sem módulo continua válida e
-- é exibida num grupo "Geral". Assim nenhuma trilha existente precisa de
-- backfill e a ordem de consumo atual é preservada.

-- ============================================================================
-- TABELA
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.track_modules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    track_id UUID NOT NULL REFERENCES public.tracks(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    deleted_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT track_modules_title_not_blank CHECK (length(trim(title)) > 0),
    CONSTRAINT track_modules_position_non_negative CHECK (position >= 0)
);

-- Sem unique em (track_id, position): public.lessons também não tem, a
-- unicidade é imposta na aplicação, e um índice único aqui quebraria a
-- reordenação de módulos no meio do caminho.
CREATE INDEX IF NOT EXISTS idx_track_modules_track_position
    ON public.track_modules (track_id, position)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS track_modules_updated_at ON public.track_modules;
CREATE TRIGGER track_modules_updated_at
    BEFORE UPDATE
    ON public.track_modules
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

COMMENT ON TABLE public.track_modules IS
    'Agrupamento de aulas dentro de uma trilha. lessons.module_id é nullable:
     aulas sem módulo são exibidas num grupo "Geral" no topo da trilha.';
COMMENT ON COLUMN public.track_modules.position IS
    'Ordem do módulo dentro da trilha. Módulos vêm depois das aulas sem módulo.';

-- ============================================================================
-- VÍNCULO COM AS AULAS
-- ============================================================================

ALTER TABLE public.lessons
    ADD COLUMN IF NOT EXISTS module_id UUID
    REFERENCES public.track_modules(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_lessons_module_position
    ON public.lessons (module_id, position)
    WHERE deleted_at IS NULL;

COMMENT ON COLUMN public.lessons.module_id IS
    'Módulo ao qual a aula pertence. NULL = aula solta, exibida em "Geral".';

-- Integridade que um CHECK não alcança: o módulo precisa ser da mesma trilha da
-- aula. A aplicação já valida, mas isso aqui fecha a porta para escrita direta
-- no banco e para qualquer rota futura que esqueça a checagem.
CREATE OR REPLACE FUNCTION public.validate_lesson_module_track()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_module_track_id UUID;
BEGIN
    IF NEW.module_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT m.track_id
    INTO v_module_track_id
    FROM public.track_modules m
    WHERE m.id = NEW.module_id
      AND m.deleted_at IS NULL;

    IF v_module_track_id IS NULL THEN
        RAISE EXCEPTION 'lesson_module_not_found' USING ERRCODE = 'P0002';
    END IF;

    IF v_module_track_id <> NEW.track_id THEN
        RAISE EXCEPTION 'lesson_module_track_mismatch' USING ERRCODE = 'P0001';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_lesson_module_track_trigger ON public.lessons;
CREATE TRIGGER validate_lesson_module_track_trigger
    BEFORE INSERT OR UPDATE OF module_id, track_id
    ON public.lessons
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_lesson_module_track();

-- ============================================================================
-- ROW LEVEL SECURITY — espelha lessons_*_policy (migration 0021)
-- ============================================================================

ALTER TABLE public.track_modules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS track_modules_select_policy ON public.track_modules;
DROP POLICY IF EXISTS track_modules_insert_policy ON public.track_modules;
DROP POLICY IF EXISTS track_modules_update_policy ON public.track_modules;
DROP POLICY IF EXISTS track_modules_delete_policy ON public.track_modules;

CREATE POLICY track_modules_select_policy ON public.track_modules
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM public.tracks t
            WHERE t.id = track_modules.track_id
              AND t.hospital_id = (SELECT public.user_hospital_id())
        )
    );

CREATE POLICY track_modules_insert_policy ON public.track_modules
    FOR INSERT
    WITH CHECK (
        (SELECT public.is_manager())
        AND EXISTS (
            SELECT 1
            FROM public.tracks t
            WHERE t.id = track_modules.track_id
              AND t.hospital_id = (SELECT public.user_hospital_id())
        )
    );

CREATE POLICY track_modules_update_policy ON public.track_modules
    FOR UPDATE
    USING (
        (SELECT public.is_manager())
        AND EXISTS (
            SELECT 1
            FROM public.tracks t
            WHERE t.id = track_modules.track_id
              AND t.hospital_id = (SELECT public.user_hospital_id())
        )
    )
    WITH CHECK (
        (SELECT public.is_manager())
        AND EXISTS (
            SELECT 1
            FROM public.tracks t
            WHERE t.id = track_modules.track_id
              AND t.hospital_id = (SELECT public.user_hospital_id())
        )
    );

CREATE POLICY track_modules_delete_policy ON public.track_modules
    FOR DELETE
    USING (
        (SELECT public.is_manager())
        AND EXISTS (
            SELECT 1
            FROM public.tracks t
            WHERE t.id = track_modules.track_id
              AND t.hospital_id = (SELECT public.user_hospital_id())
        )
    );

-- ============================================================================
-- SEQUÊNCIA OBRIGATÓRIA
-- ============================================================================

-- Único ponto do sistema em que a ordem das aulas tem efeito funcional: a
-- próxima aula pendente de campanha obrigatória. Sem isto a sequência ignoraria
-- o agrupamento e saltaria entre módulos.
--
-- NULLS FIRST no módulo mantém as aulas soltas ("Geral") antes dos módulos, que
-- é exatamente a ordem de hoje para toda trilha que ainda não tem módulo.
-- Reproduz a migration 045 com a única alteração no ORDER BY do ROW_NUMBER.
CREATE OR REPLACE FUNCTION public.get_mandatory_campaign_next_lesson(
    p_hospital_id UUID,
    p_doctor_id UUID
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    WITH pending_lessons AS (
        SELECT
            c.id AS campaign_id,
            c.activated_at,
            a.applicable_due_date,
            l.id AS lesson_id,
            l.track_id,
            l.title AS lesson_title,
            l.description AS lesson_description,
            l.video_url,
            l.duration_seconds,
            l.position,
            CASE
                WHEN EXISTS (
                    SELECT 1
                    FROM public.questions q
                    WHERE q.lesson_id = l.id
                      AND q.type = 'post'
                      AND q.deleted_at IS NULL
                ) THEN 'post_test'
                ELSE 'lesson_marker'
            END AS completion_method,
            t.id AS track_id_value,
            t.title AS track_title,
            ROW_NUMBER() OVER (
                PARTITION BY c.id
                ORDER BY m.position ASC NULLS FIRST,
                         l.position ASC NULLS LAST,
                         l.id ASC
            ) AS lesson_rank
        FROM public.mandatory_track_campaigns c
        JOIN public.mandatory_campaign_assignments a
          ON a.campaign_id = c.id
         AND a.hospital_id = p_hospital_id
         AND a.doctor_id = p_doctor_id
         AND a.exited_scope_at IS NULL
        JOIN public.tracks t
          ON t.id = c.track_id
         AND t.hospital_id = p_hospital_id
         AND t.deleted_at IS NULL
        JOIN public.lessons l
          ON l.track_id = t.id
         AND l.deleted_at IS NULL
        LEFT JOIN public.track_modules m
          ON m.id = l.module_id
         AND m.deleted_at IS NULL
        JOIN public.profiles p
          ON p.id = p_doctor_id
         AND p.hospital_id = p_hospital_id
         AND p.role = 'doctor'
         AND p.deleted_at IS NULL
        WHERE c.hospital_id = p_hospital_id
          AND c.status = 'active'
          AND NOT EXISTS (
              SELECT 1
              FROM public.lesson_completions lc
              WHERE lc.hospital_id = p_hospital_id
                AND lc.doctor_id = p_doctor_id
                AND lc.lesson_id = l.id
          )
    ), first_pending_lesson AS (
        SELECT *
        FROM pending_lessons
        WHERE lesson_rank = 1
    )
    SELECT jsonb_build_object(
        'lesson', jsonb_build_object(
            'id', lesson_id,
            'track_id', track_id,
            'title', lesson_title,
            'description', lesson_description,
            'video_url', video_url,
            'duration_seconds', duration_seconds,
            'position', position
        ),
        'track', jsonb_build_object(
            'id', track_id_value,
            'title', track_title
        ),
        'campaign_id', campaign_id,
        'applicable_due_date', applicable_due_date,
        'activated_at', activated_at,
        'is_overdue', applicable_due_date < CURRENT_DATE,
        'completion_method', completion_method,
        'start_url', '/lessons/' || lesson_id::TEXT
    )
    FROM first_pending_lesson
    ORDER BY applicable_due_date ASC, activated_at ASC, campaign_id ASC, lesson_id ASC
    LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.get_mandatory_campaign_next_lesson(UUID, UUID)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_mandatory_campaign_next_lesson(UUID, UUID)
    TO service_role;

REVOKE EXECUTE ON FUNCTION public.validate_lesson_module_track()
    FROM PUBLIC, anon, authenticated;
