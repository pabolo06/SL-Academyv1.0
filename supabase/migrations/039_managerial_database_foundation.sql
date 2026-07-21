-- Managerial database foundation: hospital sectors, teams, team assignments,
-- educational interventions, schedule-slot team ownership, swap RPC hardening,
-- and managerial doubt metadata.

-- ============================================================================
-- TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.hospital_sectors (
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
    CONSTRAINT hospital_sectors_name_not_blank CHECK (length(trim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.hospital_teams (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    sector_id UUID REFERENCES public.hospital_sectors(id) ON DELETE RESTRICT,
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

ALTER TABLE public.hospital_teams
    ADD COLUMN IF NOT EXISTS sector_id UUID;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.hospital_teams'::regclass
          AND conname = 'hospital_teams_sector_id_fkey'
    ) THEN
        ALTER TABLE public.hospital_teams
            ADD CONSTRAINT hospital_teams_sector_id_fkey
            FOREIGN KEY (sector_id)
            REFERENCES public.hospital_sectors(id)
            ON DELETE RESTRICT;
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.doctor_team_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES public.hospital_teams(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member',
    is_primary BOOLEAN NOT NULL DEFAULT false,
    assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    ended_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT doctor_team_assignments_role_check CHECK (
        role IN ('member', 'lead', 'supervisor', 'support')
    ),
    CONSTRAINT doctor_team_assignments_ended_after_started CHECK (
        ended_at IS NULL OR ended_at >= started_at
    )
);

ALTER TABLE public.doctor_team_assignments
    ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member',
    ADD COLUMN IF NOT EXISTS started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now();

ALTER TABLE public.doctor_team_assignments
    ALTER COLUMN role SET DEFAULT 'member',
    ALTER COLUMN role SET NOT NULL,
    ALTER COLUMN is_primary SET DEFAULT false,
    ALTER COLUMN is_primary SET NOT NULL,
    ALTER COLUMN started_at SET DEFAULT now(),
    ALTER COLUMN started_at SET NOT NULL,
    ALTER COLUMN updated_at SET DEFAULT now(),
    ALTER COLUMN updated_at SET NOT NULL;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.doctor_team_assignments'::regclass
          AND conname = 'doctor_team_assignments_ended_after_created'
    ) THEN
        ALTER TABLE public.doctor_team_assignments
            DROP CONSTRAINT doctor_team_assignments_ended_after_created;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.doctor_team_assignments'::regclass
          AND conname = 'doctor_team_assignments_role_check'
    ) THEN
        ALTER TABLE public.doctor_team_assignments
            ADD CONSTRAINT doctor_team_assignments_role_check
            CHECK (role IN ('member', 'lead', 'supervisor', 'support'));
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.doctor_team_assignments'::regclass
          AND conname = 'doctor_team_assignments_ended_after_started'
    ) THEN
        ALTER TABLE public.doctor_team_assignments
            ADD CONSTRAINT doctor_team_assignments_ended_after_started
            CHECK (ended_at IS NULL OR ended_at >= started_at);
    END IF;
END;
$$;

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

ALTER TABLE public.schedule_slots
    ADD COLUMN IF NOT EXISTS team_id UUID,
    ADD COLUMN IF NOT EXISTS hospital_id UUID;

UPDATE public.schedule_slots ss
SET hospital_id = s.hospital_id
FROM public.schedules s
WHERE ss.schedule_id = s.id
  AND ss.hospital_id IS NULL;

ALTER TABLE public.schedule_slots
    ALTER COLUMN hospital_id SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.schedule_slots'::regclass
          AND conname = 'schedule_slots_hospital_id_fkey'
    ) THEN
        ALTER TABLE public.schedule_slots
            ADD CONSTRAINT schedule_slots_hospital_id_fkey
            FOREIGN KEY (hospital_id)
            REFERENCES public.hospitals(id)
            ON DELETE CASCADE;
    END IF;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.schedule_slots'::regclass
          AND conname = 'schedule_slots_team_id_fkey'
    ) THEN
        ALTER TABLE public.schedule_slots
            ADD CONSTRAINT schedule_slots_team_id_fkey
            FOREIGN KEY (team_id)
            REFERENCES public.hospital_teams(id)
            ON DELETE RESTRICT;
    END IF;
END;
$$;

INSERT INTO public.hospital_sectors (
    hospital_id,
    name,
    description,
    is_active
)
SELECT
    h.id,
    'Sem setor classificado',
    'Setor padrão para dados legados sem classificação operacional.',
    true
FROM public.hospitals h
WHERE NOT EXISTS (
    SELECT 1
    FROM public.hospital_sectors hs
    WHERE hs.hospital_id = h.id
      AND lower(hs.name) = lower('Sem setor classificado')
      AND hs.deleted_at IS NULL
);

UPDATE public.hospital_teams ht
SET sector_id = hs.id
FROM public.hospital_sectors hs
WHERE ht.sector_id IS NULL
  AND hs.hospital_id = ht.hospital_id
  AND lower(hs.name) = lower('Sem setor classificado')
  AND hs.deleted_at IS NULL;

ALTER TABLE public.hospital_teams
    ALTER COLUMN sector_id SET NOT NULL;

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

CREATE OR REPLACE FUNCTION public.validate_hospital_sector_tenant()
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

CREATE OR REPLACE FUNCTION public.validate_hospital_team_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.sector_id IS NULL THEN
        SELECT hs.id
        INTO NEW.sector_id
        FROM public.hospital_sectors hs
        WHERE hs.hospital_id = NEW.hospital_id
          AND lower(hs.name) = lower('Sem setor classificado')
          AND hs.deleted_at IS NULL
        ORDER BY hs.created_at ASC
        LIMIT 1;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.hospital_sectors hs
        WHERE hs.id = NEW.sector_id
          AND hs.hospital_id = NEW.hospital_id
          AND hs.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'sector_id must belong to the team hospital'
            USING ERRCODE = '23514';
    END IF;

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

CREATE OR REPLACE FUNCTION public.validate_schedule_slot_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_schedule_hospital_id UUID;
BEGIN
    SELECT s.hospital_id
    INTO v_schedule_hospital_id
    FROM public.schedules s
    WHERE s.id = NEW.schedule_id;

    IF v_schedule_hospital_id IS NULL THEN
        RAISE EXCEPTION 'schedule_id must reference an existing schedule'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.hospital_id IS DISTINCT FROM v_schedule_hospital_id THEN
        RAISE EXCEPTION 'hospital_id must match the schedule hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.doctor_id
          AND p.hospital_id = v_schedule_hospital_id
          AND p.role = 'doctor'
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'doctor_id must be an active doctor in the schedule hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.team_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.hospital_teams ht
        WHERE ht.id = NEW.team_id
          AND ht.hospital_id = v_schedule_hospital_id
          AND ht.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'team_id must belong to the schedule hospital'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_shift_swap_request_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.requester_id
          AND p.hospital_id = NEW.hospital_id
          AND p.role = 'doctor'
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'requester_id must be an active doctor in the swap hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = NEW.target_id
          AND p.hospital_id = NEW.hospital_id
          AND p.role = 'doctor'
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'target_id must be an active doctor in the swap hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.schedule_slots ss
        JOIN public.schedules s ON s.id = ss.schedule_id
        WHERE ss.id = NEW.slot_id
          AND s.hospital_id = NEW.hospital_id
    ) THEN
        RAISE EXCEPTION 'slot_id must belong to the swap hospital'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_final_shift_swap_status_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF OLD.status IN (
        'APPROVED_MANUAL'::public.shift_swap_status,
        'APPROVED_AUTO'::public.shift_swap_status,
        'REJECTED'::public.shift_swap_status,
        'CANCELLED'::public.shift_swap_status
    )
    AND NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'final swap status cannot be changed'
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

CREATE OR REPLACE FUNCTION public.ensure_single_primary_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.is_primary = true AND NEW.ended_at IS NULL THEN
        UPDATE public.doctor_team_assignments dta
        SET
            is_primary = false,
            updated_at = now()
        WHERE dta.hospital_id = NEW.hospital_id
          AND dta.doctor_id = NEW.doctor_id
          AND dta.ended_at IS NULL
          AND dta.is_primary = true
          AND dta.id <> NEW.id;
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

CREATE INDEX IF NOT EXISTS idx_hospital_sectors_active
    ON public.hospital_sectors(hospital_id, is_active)
    WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_hospital_sectors_name_unique
    ON public.hospital_sectors(hospital_id, lower(name))
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS hospital_teams_hospital_sector_active_idx
    ON public.hospital_teams(hospital_id, sector_id, is_active)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS hospital_teams_hospital_active_idx
    ON public.hospital_teams(hospital_id, is_active)
    WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_hospital_teams_name_unique
    ON public.hospital_teams(hospital_id, lower(name))
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS doctor_team_assignments_team_active_idx
    ON public.doctor_team_assignments(hospital_id, team_id)
    WHERE ended_at IS NULL;

CREATE INDEX IF NOT EXISTS doctor_team_assignments_doctor_active_idx
    ON public.doctor_team_assignments(hospital_id, doctor_id)
    WHERE ended_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS doctor_team_assignments_active_pair_unique_idx
    ON public.doctor_team_assignments(hospital_id, doctor_id, team_id)
    WHERE ended_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS doctor_team_assignments_primary_unique_idx
    ON public.doctor_team_assignments(hospital_id, doctor_id)
    WHERE ended_at IS NULL AND is_primary = true;

CREATE INDEX IF NOT EXISTS schedule_slots_team_date_idx
    ON public.schedule_slots(team_id, slot_date)
    WHERE team_id IS NOT NULL;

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

DROP TRIGGER IF EXISTS hospital_sectors_validate_tenant ON public.hospital_sectors;
CREATE TRIGGER hospital_sectors_validate_tenant
    BEFORE INSERT OR UPDATE
    ON public.hospital_sectors
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_hospital_sector_tenant();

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

DROP TRIGGER IF EXISTS doctor_team_assignments_single_primary
    ON public.doctor_team_assignments;
CREATE TRIGGER doctor_team_assignments_single_primary
    BEFORE INSERT OR UPDATE OF doctor_id, hospital_id, is_primary, ended_at
    ON public.doctor_team_assignments
    FOR EACH ROW
    EXECUTE FUNCTION public.ensure_single_primary_assignment();

DROP TRIGGER IF EXISTS schedule_slots_validate_tenant ON public.schedule_slots;
CREATE TRIGGER schedule_slots_validate_tenant
    BEFORE INSERT OR UPDATE OF schedule_id, hospital_id, doctor_id, team_id
    ON public.schedule_slots
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_schedule_slot_tenant();

DROP TRIGGER IF EXISTS shift_swap_requests_validate_tenant ON public.shift_swap_requests;
CREATE TRIGGER shift_swap_requests_validate_tenant
    BEFORE INSERT OR UPDATE OF hospital_id, requester_id, target_id, slot_id
    ON public.shift_swap_requests
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_shift_swap_request_tenant();

DROP TRIGGER IF EXISTS shift_swap_requests_prevent_final_status_change
    ON public.shift_swap_requests;
CREATE TRIGGER shift_swap_requests_prevent_final_status_change
    BEFORE UPDATE OF status
    ON public.shift_swap_requests
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_final_shift_swap_status_change();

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

DROP TRIGGER IF EXISTS hospital_sectors_updated_at ON public.hospital_sectors;
CREATE TRIGGER hospital_sectors_updated_at
    BEFORE UPDATE
    ON public.hospital_sectors
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS hospital_teams_updated_at ON public.hospital_teams;
CREATE TRIGGER hospital_teams_updated_at
    BEFORE UPDATE
    ON public.hospital_teams
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS doctor_team_assignments_updated_at
    ON public.doctor_team_assignments;
CREATE TRIGGER doctor_team_assignments_updated_at
    BEFORE UPDATE
    ON public.doctor_team_assignments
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

ALTER TABLE public.hospital_sectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospital_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_team_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.educational_interventions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedule_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_swap_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hospital_sectors_select" ON public.hospital_sectors;
DROP POLICY IF EXISTS "hospital_sectors_insert" ON public.hospital_sectors;
DROP POLICY IF EXISTS "hospital_sectors_update" ON public.hospital_sectors;
DROP POLICY IF EXISTS "hospital_sectors_delete" ON public.hospital_sectors;

CREATE POLICY "hospital_sectors_select"
    ON public.hospital_sectors FOR SELECT
    USING (hospital_id = (SELECT public.user_hospital_id()));

CREATE POLICY "hospital_sectors_insert"
    ON public.hospital_sectors FOR INSERT
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY "hospital_sectors_update"
    ON public.hospital_sectors FOR UPDATE
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    )
    WITH CHECK (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY "hospital_sectors_delete"
    ON public.hospital_sectors FOR DELETE
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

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

-- ============================================================================
-- ATOMIC SHIFT SWAP APPROVAL
-- ============================================================================

DROP FUNCTION IF EXISTS public.approve_shift_swap_atomic(UUID, UUID, UUID);
DROP FUNCTION IF EXISTS public.approve_shift_swap_atomic(UUID, UUID, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.approve_shift_swap_atomic(
    p_request_id UUID,
    p_manager_id UUID,
    p_hospital_id UUID,
    p_new_status TEXT DEFAULT 'APPROVED_MANUAL'
)
RETURNS SETOF public.shift_swap_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_swap public.shift_swap_requests;
    v_slot public.schedule_slots;
BEGIN
    IF p_new_status NOT IN ('APPROVED_MANUAL', 'APPROVED_AUTO') THEN
        RAISE EXCEPTION 'invalid_swap_status: %', p_new_status
            USING ERRCODE = 'P0005';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = p_manager_id
          AND p.hospital_id = p_hospital_id
          AND p.role = 'manager'
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'manager_not_found_or_wrong_hospital'
            USING ERRCODE = 'P0006';
    END IF;

    SELECT *
    INTO v_swap
    FROM public.shift_swap_requests
    WHERE id = p_request_id
      AND hospital_id = p_hospital_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'swap_not_found'
            USING ERRCODE = 'P0001';
    END IF;

    IF v_swap.status <> 'PENDING_MANAGER'::public.shift_swap_status THEN
        RAISE EXCEPTION 'swap_not_pending'
            USING ERRCODE = 'P0002';
    END IF;

    SELECT ss.*
    INTO v_slot
    FROM public.schedule_slots ss
    JOIN public.schedules s ON s.id = ss.schedule_id
    WHERE ss.id = v_swap.slot_id
      AND s.hospital_id = p_hospital_id
    FOR UPDATE OF ss;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'slot_not_found_or_wrong_hospital'
            USING ERRCODE = 'P0003';
    END IF;

    IF v_slot.doctor_id <> v_swap.requester_id THEN
        RAISE EXCEPTION 'slot_already_reassigned'
            USING ERRCODE = 'P0004';
    END IF;

    IF v_slot.team_id IS NULL THEN
        RAISE EXCEPTION 'slot_team_required'
            USING ERRCODE = 'P0007';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.doctor_team_assignments dta
        WHERE dta.hospital_id = p_hospital_id
          AND dta.doctor_id = v_swap.target_id
          AND dta.team_id = v_slot.team_id
          AND dta.ended_at IS NULL
    ) THEN
        RAISE EXCEPTION 'target_doctor_not_active_in_slot_team'
            USING ERRCODE = 'P0008';
    END IF;

    UPDATE public.schedule_slots
    SET doctor_id = v_swap.target_id
    WHERE id = v_slot.id
      AND doctor_id = v_swap.requester_id;

    UPDATE public.shift_swap_requests
    SET
        status = p_new_status::public.shift_swap_status,
        reviewed_by = p_manager_id,
        reviewed_at = now()
    WHERE id = p_request_id
      AND hospital_id = p_hospital_id
      AND status = 'PENDING_MANAGER'::public.shift_swap_status
    RETURNING * INTO v_swap;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'swap_not_pending'
            USING ERRCODE = 'P0002';
    END IF;

    RETURN NEXT v_swap;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.approve_shift_swap_atomic(UUID, UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_shift_swap_atomic(UUID, UUID, UUID, TEXT) TO service_role;

COMMENT ON TABLE public.hospital_teams IS 'Hospital-scoped managerial teams for risk and education operations';
COMMENT ON TABLE public.hospital_sectors IS 'Hospital-scoped operational sectors used to classify teams';
COMMENT ON TABLE public.doctor_team_assignments IS 'Historical assignments between doctors and hospital teams';
COMMENT ON TABLE public.educational_interventions IS 'Managerial educational interventions with derived overdue state outside the database';
COMMENT ON COLUMN public.schedule_slots.team_id IS 'Operational team responsible for the schedule slot; shift remains the physical shift label';
COMMENT ON COLUMN public.doubts.criticality IS 'Managerial criticality: Critica, Alta, Media, or Baixa';
COMMENT ON COLUMN public.doubts.criticality_source IS 'Source of the current criticality classification, for example ai or manager';
COMMENT ON COLUMN public.doubts.theme IS 'Managerial theme used for grouping and triage';
