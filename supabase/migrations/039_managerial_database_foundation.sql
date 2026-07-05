-- Managerial database foundation: hospital teams, team assignments,
-- educational interventions, and managerial doubt metadata.

-- ============================================================================
-- TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.hospital_teams (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    deleted_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT hospital_teams_name_not_blank CHECK (length(trim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.doctor_team_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES public.hospital_teams(id) ON DELETE CASCADE,
    is_primary BOOLEAN NOT NULL DEFAULT true,
    assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    ended_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT doctor_team_assignments_ended_after_created CHECK (
        ended_at IS NULL OR ended_at >= created_at
    )
);

CREATE TABLE IF NOT EXISTS public.educational_interventions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES public.hospital_teams(id) ON DELETE RESTRICT,
    doctor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    track_id UUID REFERENCES public.tracks(id) ON DELETE SET NULL,
    doubt_id UUID REFERENCES public.doubts(id) ON DELETE SET NULL,
    origin_type TEXT,
    origin_factor TEXT,
    title TEXT NOT NULL,
    description TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    responsible_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    due_date DATE,
    result_note TEXT,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    deleted_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT educational_interventions_title_not_blank CHECK (length(trim(title)) > 0),
    CONSTRAINT educational_interventions_status_check CHECK (
        status IN ('open', 'in_progress', 'completed', 'cancelled')
    )
);

-- ============================================================================
-- DOUBTS MANAGERIAL FIELDS
-- ============================================================================

ALTER TABLE public.doubts
    ADD COLUMN IF NOT EXISTS criticality TEXT,
    ADD COLUMN IF NOT EXISTS criticality_source TEXT,
    ADD COLUMN IF NOT EXISTS criticality_reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS criticality_reviewed_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS theme TEXT,
    ADD COLUMN IF NOT EXISTS theme_reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS theme_reviewed_at TIMESTAMP WITH TIME ZONE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'doubts_criticality_check'
          AND conrelid = 'public.doubts'::regclass
    ) THEN
        ALTER TABLE public.doubts
            ADD CONSTRAINT doubts_criticality_check CHECK (
                criticality IS NULL
                OR criticality IN ('Critica', 'Alta', 'Media', 'Baixa')
            );
    END IF;
END;
$$;

-- ============================================================================
-- RELATIONAL TENANCY VALIDATION
-- ============================================================================

CREATE OR REPLACE FUNCTION public.validate_hospital_team_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.created_by IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.created_by
          AND p.hospital_id = NEW.hospital_id
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'created_by must belong to the same hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.updated_by IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.updated_by
          AND p.hospital_id = NEW.hospital_id
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'updated_by must belong to the same hospital'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_doctor_team_assignment_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.hospital_teams ht
        WHERE ht.id = NEW.team_id
          AND ht.hospital_id = NEW.hospital_id
          AND ht.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'team_id must belong to the assignment hospital'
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

CREATE OR REPLACE FUNCTION public.validate_educational_intervention_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.hospital_teams ht
        WHERE ht.id = NEW.team_id
          AND ht.hospital_id = NEW.hospital_id
          AND ht.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'team_id must belong to the intervention hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.doctor_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.doctor_id
          AND p.hospital_id = NEW.hospital_id
          AND p.role = 'doctor'
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'doctor_id must be an active doctor in the intervention hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.track_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.tracks t
        WHERE t.id = NEW.track_id
          AND t.hospital_id = NEW.hospital_id
          AND t.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'track_id must belong to the intervention hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.doubt_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.doubts d
        JOIN public.lessons l ON l.id = d.lesson_id
        JOIN public.tracks t ON t.id = l.track_id
        WHERE d.id = NEW.doubt_id
          AND t.hospital_id = NEW.hospital_id
          AND d.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'doubt_id must belong to the intervention hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.responsible_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.responsible_id
          AND p.hospital_id = NEW.hospital_id
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'responsible_id must belong to the intervention hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.created_by IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.created_by
          AND p.hospital_id = NEW.hospital_id
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'created_by must belong to the intervention hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.updated_by IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.updated_by
          AND p.hospital_id = NEW.hospital_id
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'updated_by must belong to the intervention hospital'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_doubt_managerial_review_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    doubt_hospital_id UUID;
BEGIN
    IF NEW.criticality_reviewed_by IS NULL
       AND NEW.theme_reviewed_by IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT t.hospital_id
    INTO doubt_hospital_id
    FROM public.lessons l
    JOIN public.tracks t ON t.id = l.track_id
    WHERE l.id = NEW.lesson_id;

    IF doubt_hospital_id IS NULL THEN
        RAISE EXCEPTION 'doubt lesson must belong to a hospital track'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.criticality_reviewed_by IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.criticality_reviewed_by
          AND p.hospital_id = doubt_hospital_id
          AND p.role = 'manager'
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'criticality reviewer must be a manager in the doubt hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.theme_reviewed_by IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.theme_reviewed_by
          AND p.hospital_id = doubt_hospital_id
          AND p.role = 'manager'
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'theme reviewer must be a manager in the doubt hospital'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

-- ============================================================================
-- INDEXES
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_hospital_teams_active
    ON public.hospital_teams(hospital_id, is_active)
    WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_hospital_teams_name_unique
    ON public.hospital_teams(hospital_id, lower(name))
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_doctor_team_assignments_team
    ON public.doctor_team_assignments(hospital_id, team_id)
    WHERE ended_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_doctor_team_assignments_doctor
    ON public.doctor_team_assignments(hospital_id, doctor_id)
    WHERE ended_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_doctor_team_assignments_primary_unique
    ON public.doctor_team_assignments(hospital_id, doctor_id)
    WHERE ended_at IS NULL AND is_primary = true;

CREATE INDEX IF NOT EXISTS idx_interventions_status_due
    ON public.educational_interventions(hospital_id, status, due_date)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_interventions_team_status
    ON public.educational_interventions(hospital_id, team_id, status)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_interventions_hospital_created
    ON public.educational_interventions(hospital_id, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_interventions_doctor
    ON public.educational_interventions(doctor_id)
    WHERE doctor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_interventions_track
    ON public.educational_interventions(track_id)
    WHERE track_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_interventions_doubt
    ON public.educational_interventions(doubt_id)
    WHERE doubt_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_doubts_status_criticality_created
    ON public.doubts(status, criticality, created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_doubts_theme
    ON public.doubts(theme)
    WHERE theme IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_doubts_profile_created
    ON public.doubts(profile_id, created_at DESC)
    WHERE deleted_at IS NULL;

-- ============================================================================
-- TRIGGERS
-- ============================================================================

DROP TRIGGER IF EXISTS hospital_teams_validate_tenant ON public.hospital_teams;
CREATE TRIGGER hospital_teams_validate_tenant
    BEFORE INSERT OR UPDATE
    ON public.hospital_teams
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_hospital_team_tenant();

DROP TRIGGER IF EXISTS doctor_team_assignments_validate_tenant
    ON public.doctor_team_assignments;
CREATE TRIGGER doctor_team_assignments_validate_tenant
    BEFORE INSERT OR UPDATE
    ON public.doctor_team_assignments
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_doctor_team_assignment_tenant();

DROP TRIGGER IF EXISTS educational_interventions_validate_tenant
    ON public.educational_interventions;
CREATE TRIGGER educational_interventions_validate_tenant
    BEFORE INSERT OR UPDATE
    ON public.educational_interventions
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_educational_intervention_tenant();

DROP TRIGGER IF EXISTS doubts_managerial_review_validate_tenant ON public.doubts;
CREATE TRIGGER doubts_managerial_review_validate_tenant
    BEFORE INSERT OR UPDATE OF criticality_reviewed_by, theme_reviewed_by, lesson_id
    ON public.doubts
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_doubt_managerial_review_tenant();

DROP TRIGGER IF EXISTS hospital_teams_updated_at ON public.hospital_teams;
CREATE TRIGGER hospital_teams_updated_at
    BEFORE UPDATE
    ON public.hospital_teams
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS educational_interventions_updated_at
    ON public.educational_interventions;
CREATE TRIGGER educational_interventions_updated_at
    BEFORE UPDATE
    ON public.educational_interventions
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- ============================================================================
-- ROW LEVEL SECURITY
-- ============================================================================

ALTER TABLE public.hospital_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_team_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.educational_interventions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hospital_teams_select" ON public.hospital_teams;
DROP POLICY IF EXISTS "hospital_teams_insert" ON public.hospital_teams;
DROP POLICY IF EXISTS "hospital_teams_update" ON public.hospital_teams;
DROP POLICY IF EXISTS "hospital_teams_delete" ON public.hospital_teams;

CREATE POLICY "hospital_teams_select"
    ON public.hospital_teams FOR SELECT
    USING (hospital_id = (SELECT public.user_hospital_id()));

CREATE POLICY "hospital_teams_insert"
    ON public.hospital_teams FOR INSERT
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY "hospital_teams_update"
    ON public.hospital_teams FOR UPDATE
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    )
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY "hospital_teams_delete"
    ON public.hospital_teams FOR DELETE
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

DROP POLICY IF EXISTS "doctor_team_assignments_select" ON public.doctor_team_assignments;
DROP POLICY IF EXISTS "doctor_team_assignments_insert" ON public.doctor_team_assignments;
DROP POLICY IF EXISTS "doctor_team_assignments_update" ON public.doctor_team_assignments;
DROP POLICY IF EXISTS "doctor_team_assignments_delete" ON public.doctor_team_assignments;

CREATE POLICY "doctor_team_assignments_select"
    ON public.doctor_team_assignments FOR SELECT
    USING (hospital_id = (SELECT public.user_hospital_id()));

CREATE POLICY "doctor_team_assignments_insert"
    ON public.doctor_team_assignments FOR INSERT
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
        AND EXISTS (
            SELECT 1
            FROM public.hospital_teams ht
            WHERE ht.id = doctor_team_assignments.team_id
              AND ht.hospital_id = (SELECT public.user_hospital_id())
              AND ht.deleted_at IS NULL
        )
        AND EXISTS (
            SELECT 1
            FROM public.profiles p
            WHERE p.id = doctor_team_assignments.doctor_id
              AND p.hospital_id = (SELECT public.user_hospital_id())
              AND p.role = 'doctor'
              AND p.deleted_at IS NULL
        )
    );

CREATE POLICY "doctor_team_assignments_update"
    ON public.doctor_team_assignments FOR UPDATE
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    )
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
        AND EXISTS (
            SELECT 1
            FROM public.hospital_teams ht
            WHERE ht.id = doctor_team_assignments.team_id
              AND ht.hospital_id = (SELECT public.user_hospital_id())
              AND ht.deleted_at IS NULL
        )
        AND EXISTS (
            SELECT 1
            FROM public.profiles p
            WHERE p.id = doctor_team_assignments.doctor_id
              AND p.hospital_id = (SELECT public.user_hospital_id())
              AND p.role = 'doctor'
              AND p.deleted_at IS NULL
        )
    );

CREATE POLICY "doctor_team_assignments_delete"
    ON public.doctor_team_assignments FOR DELETE
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

DROP POLICY IF EXISTS "educational_interventions_select" ON public.educational_interventions;
DROP POLICY IF EXISTS "educational_interventions_insert" ON public.educational_interventions;
DROP POLICY IF EXISTS "educational_interventions_update" ON public.educational_interventions;
DROP POLICY IF EXISTS "educational_interventions_delete" ON public.educational_interventions;

CREATE POLICY "educational_interventions_select"
    ON public.educational_interventions FOR SELECT
    USING (hospital_id = (SELECT public.user_hospital_id()));

CREATE POLICY "educational_interventions_insert"
    ON public.educational_interventions FOR INSERT
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
        AND EXISTS (
            SELECT 1
            FROM public.hospital_teams ht
            WHERE ht.id = educational_interventions.team_id
              AND ht.hospital_id = (SELECT public.user_hospital_id())
              AND ht.deleted_at IS NULL
        )
        AND (
            educational_interventions.doctor_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM public.profiles p
                WHERE p.id = educational_interventions.doctor_id
                  AND p.hospital_id = (SELECT public.user_hospital_id())
                  AND p.role = 'doctor'
                  AND p.deleted_at IS NULL
            )
        )
        AND (
            educational_interventions.track_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM public.tracks t
                WHERE t.id = educational_interventions.track_id
                  AND t.hospital_id = (SELECT public.user_hospital_id())
                  AND t.deleted_at IS NULL
            )
        )
        AND (
            educational_interventions.doubt_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM public.doubts d
                JOIN public.lessons l ON l.id = d.lesson_id
                JOIN public.tracks t ON t.id = l.track_id
                WHERE d.id = educational_interventions.doubt_id
                  AND t.hospital_id = (SELECT public.user_hospital_id())
                  AND d.deleted_at IS NULL
            )
        )
    );

CREATE POLICY "educational_interventions_update"
    ON public.educational_interventions FOR UPDATE
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    )
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
        AND EXISTS (
            SELECT 1
            FROM public.hospital_teams ht
            WHERE ht.id = educational_interventions.team_id
              AND ht.hospital_id = (SELECT public.user_hospital_id())
              AND ht.deleted_at IS NULL
        )
        AND (
            educational_interventions.doctor_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM public.profiles p
                WHERE p.id = educational_interventions.doctor_id
                  AND p.hospital_id = (SELECT public.user_hospital_id())
                  AND p.role = 'doctor'
                  AND p.deleted_at IS NULL
            )
        )
        AND (
            educational_interventions.track_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM public.tracks t
                WHERE t.id = educational_interventions.track_id
                  AND t.hospital_id = (SELECT public.user_hospital_id())
                  AND t.deleted_at IS NULL
            )
        )
        AND (
            educational_interventions.doubt_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM public.doubts d
                JOIN public.lessons l ON l.id = d.lesson_id
                JOIN public.tracks t ON t.id = l.track_id
                WHERE d.id = educational_interventions.doubt_id
                  AND t.hospital_id = (SELECT public.user_hospital_id())
                  AND d.deleted_at IS NULL
            )
        )
    );

CREATE POLICY "educational_interventions_delete"
    ON public.educational_interventions FOR DELETE
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

COMMENT ON TABLE public.hospital_teams IS 'Hospital-scoped managerial teams for risk and education operations';
COMMENT ON TABLE public.doctor_team_assignments IS 'Historical assignments between doctors and hospital teams';
COMMENT ON TABLE public.educational_interventions IS 'Managerial educational interventions with derived overdue state outside the database';
COMMENT ON COLUMN public.doubts.criticality IS 'Managerial criticality: Critica, Alta, Media, or Baixa';
COMMENT ON COLUMN public.doubts.criticality_source IS 'Source of the current criticality classification, for example ai or manager';
COMMENT ON COLUMN public.doubts.theme IS 'Managerial theme used for grouping and triage';
