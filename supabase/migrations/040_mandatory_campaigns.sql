-- Mandatory track campaigns and append-only lesson completions.
-- This migration adds only the six campaign-domain tables. Existing content
-- tables remain unchanged and campaign metadata is kept in this domain.

-- ============================================================================
-- TABLES
-- ============================================================================

CREATE TABLE public.mandatory_track_campaigns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    track_id UUID NOT NULL REFERENCES public.tracks(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'draft',
    original_due_date DATE,
    current_due_date DATE,
    activated_at TIMESTAMPTZ,
    activated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT mandatory_track_campaigns_status_check
        CHECK (status IN ('draft', 'active', 'archived')),
    CONSTRAINT mandatory_track_campaigns_active_fields_check
        CHECK (
            status <> 'active'
            OR (
                original_due_date IS NOT NULL
                AND current_due_date IS NOT NULL
                AND activated_at IS NOT NULL
            )
        )
);

CREATE UNIQUE INDEX mandatory_track_campaigns_current_track_uidx
    ON public.mandatory_track_campaigns (track_id)
    WHERE status IN ('draft', 'active');

CREATE INDEX mandatory_track_campaigns_hospital_status_idx
    ON public.mandatory_track_campaigns (hospital_id, status, updated_at DESC);

CREATE TABLE public.mandatory_campaign_team_scopes (
    campaign_id UUID NOT NULL
        REFERENCES public.mandatory_track_campaigns(id) ON DELETE CASCADE,
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES public.hospital_teams(id) ON DELETE RESTRICT,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (campaign_id, team_id)
);

CREATE INDEX mandatory_campaign_team_scopes_hospital_idx
    ON public.mandatory_campaign_team_scopes (hospital_id, team_id);

CREATE TABLE public.mandatory_campaign_sector_scopes (
    campaign_id UUID NOT NULL
        REFERENCES public.mandatory_track_campaigns(id) ON DELETE CASCADE,
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    sector_id UUID NOT NULL REFERENCES public.hospital_sectors(id) ON DELETE RESTRICT,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (campaign_id, sector_id)
);

CREATE INDEX mandatory_campaign_sector_scopes_hospital_idx
    ON public.mandatory_campaign_sector_scopes (hospital_id, sector_id);

CREATE TABLE public.mandatory_campaign_doctor_overrides (
    campaign_id UUID NOT NULL
        REFERENCES public.mandatory_track_campaigns(id) ON DELETE CASCADE,
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (campaign_id, doctor_id),
    CONSTRAINT mandatory_campaign_doctor_overrides_action_check
        CHECK (action IN ('include', 'exclude'))
);

CREATE INDEX mandatory_campaign_doctor_overrides_hospital_idx
    ON public.mandatory_campaign_doctor_overrides (hospital_id, doctor_id);

CREATE TABLE public.mandatory_campaign_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    campaign_id UUID NOT NULL
        REFERENCES public.mandatory_track_campaigns(id) ON DELETE RESTRICT,
    doctor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    entered_scope_at TIMESTAMPTZ NOT NULL,
    exited_scope_at TIMESTAMPTZ,
    individual_due_date DATE,
    applicable_due_date DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT mandatory_campaign_assignments_scope_dates_check
        CHECK (exited_scope_at IS NULL OR exited_scope_at >= entered_scope_at)
);

CREATE UNIQUE INDEX mandatory_campaign_assignments_current_uidx
    ON public.mandatory_campaign_assignments (campaign_id, doctor_id)
    WHERE exited_scope_at IS NULL;

CREATE UNIQUE INDEX mandatory_campaign_assignments_entry_uidx
    ON public.mandatory_campaign_assignments (campaign_id, doctor_id, entered_scope_at);

CREATE INDEX mandatory_campaign_assignments_doctor_idx
    ON public.mandatory_campaign_assignments (hospital_id, doctor_id, campaign_id)
    WHERE exited_scope_at IS NULL;

CREATE TABLE public.lesson_completions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    lesson_id UUID NOT NULL REFERENCES public.lessons(id) ON DELETE RESTRICT,
    completion_method TEXT NOT NULL,
    test_attempt_id UUID REFERENCES public.test_attempts(id) ON DELETE SET NULL,
    completed_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT lesson_completions_method_check
        CHECK (completion_method IN ('post_test', 'lesson_marker')),
    CONSTRAINT lesson_completions_attempt_check
        CHECK (
            (completion_method = 'post_test' AND test_attempt_id IS NOT NULL)
            OR (completion_method = 'lesson_marker' AND test_attempt_id IS NULL)
        ),
    CONSTRAINT lesson_completions_doctor_lesson_unique UNIQUE (doctor_id, lesson_id)
);

CREATE INDEX lesson_completions_hospital_doctor_idx
    ON public.lesson_completions (hospital_id, doctor_id, completed_at DESC);

-- ============================================================================
-- INTEGRITY TRIGGERS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.validate_mandatory_campaign_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_track_hospital_id UUID;
    v_actor_hospital_id UUID;
    v_actor_role public.user_role;
BEGIN
    SELECT t.hospital_id
    INTO v_track_hospital_id
    FROM public.tracks t
    WHERE t.id = NEW.track_id
      AND t.deleted_at IS NULL;

    IF v_track_hospital_id IS NULL OR v_track_hospital_id <> NEW.hospital_id THEN
        RAISE EXCEPTION 'campaign_track_wrong_hospital'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.created_by IS NOT NULL THEN
        SELECT p.hospital_id, p.role
        INTO v_actor_hospital_id, v_actor_role
        FROM public.profiles p
        WHERE p.id = NEW.created_by
          AND p.deleted_at IS NULL;

        IF v_actor_hospital_id IS NULL
           OR v_actor_hospital_id <> NEW.hospital_id
           OR v_actor_role <> 'manager' THEN
            RAISE EXCEPTION 'campaign_created_by_invalid'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF NEW.activated_by IS NOT NULL THEN
        SELECT p.hospital_id, p.role
        INTO v_actor_hospital_id, v_actor_role
        FROM public.profiles p
        WHERE p.id = NEW.activated_by
          AND p.deleted_at IS NULL;

        IF v_actor_hospital_id IS NULL
           OR v_actor_hospital_id <> NEW.hospital_id
           OR v_actor_role <> 'manager' THEN
            RAISE EXCEPTION 'campaign_activated_by_invalid'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.original_due_date IS NOT NULL
       AND NEW.original_due_date IS DISTINCT FROM OLD.original_due_date THEN
        RAISE EXCEPTION 'campaign_original_due_date_immutable'
            USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.status = 'archived'
       AND (
           NEW.status IS DISTINCT FROM OLD.status
           OR NEW.track_id IS DISTINCT FROM OLD.track_id
           OR NEW.hospital_id IS DISTINCT FROM OLD.hospital_id
           OR NEW.original_due_date IS DISTINCT FROM OLD.original_due_date
           OR NEW.current_due_date IS DISTINCT FROM OLD.current_due_date
           OR NEW.activated_at IS DISTINCT FROM OLD.activated_at
           OR NEW.activated_by IS DISTINCT FROM OLD.activated_by
           OR NEW.created_by IS DISTINCT FROM OLD.created_by
       ) THEN
        RAISE EXCEPTION 'archived_campaign_is_terminal'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.status IN ('draft', 'active')
       AND NEW.current_due_date IS NOT NULL
       AND NEW.current_due_date < CURRENT_DATE THEN
        RAISE EXCEPTION 'campaign_current_due_date_in_past'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.status = 'active'
       AND NEW.original_due_date < CURRENT_DATE THEN
        RAISE EXCEPTION 'campaign_original_due_date_in_past'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_mandatory_campaign_team_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_campaign_hospital_id UUID;
    v_team_hospital_id UUID;
    v_actor_hospital_id UUID;
    v_actor_role public.user_role;
BEGIN
    SELECT c.hospital_id
    INTO v_campaign_hospital_id
    FROM public.mandatory_track_campaigns c
    WHERE c.id = NEW.campaign_id;

    SELECT t.hospital_id
    INTO v_team_hospital_id
    FROM public.hospital_teams t
    WHERE t.id = NEW.team_id
      AND t.is_active
      AND t.deleted_at IS NULL;

    IF v_campaign_hospital_id IS NULL
       OR v_campaign_hospital_id <> NEW.hospital_id
       OR v_team_hospital_id IS NULL
       OR v_team_hospital_id <> NEW.hospital_id THEN
        RAISE EXCEPTION 'campaign_team_scope_wrong_hospital_or_inactive'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.created_by IS NOT NULL THEN
        SELECT p.hospital_id, p.role
        INTO v_actor_hospital_id, v_actor_role
        FROM public.profiles p
        WHERE p.id = NEW.created_by
          AND p.deleted_at IS NULL;

        IF v_actor_hospital_id IS NULL
           OR v_actor_hospital_id <> NEW.hospital_id
           OR v_actor_role <> 'manager' THEN
            RAISE EXCEPTION 'campaign_team_scope_created_by_invalid'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_mandatory_campaign_sector_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_campaign_hospital_id UUID;
    v_sector_hospital_id UUID;
    v_actor_hospital_id UUID;
    v_actor_role public.user_role;
BEGIN
    SELECT c.hospital_id
    INTO v_campaign_hospital_id
    FROM public.mandatory_track_campaigns c
    WHERE c.id = NEW.campaign_id;

    SELECT s.hospital_id
    INTO v_sector_hospital_id
    FROM public.hospital_sectors s
    WHERE s.id = NEW.sector_id
      AND s.is_active
      AND s.deleted_at IS NULL;

    IF v_campaign_hospital_id IS NULL
       OR v_campaign_hospital_id <> NEW.hospital_id
       OR v_sector_hospital_id IS NULL
       OR v_sector_hospital_id <> NEW.hospital_id THEN
        RAISE EXCEPTION 'campaign_sector_scope_wrong_hospital_or_inactive'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.created_by IS NOT NULL THEN
        SELECT p.hospital_id, p.role
        INTO v_actor_hospital_id, v_actor_role
        FROM public.profiles p
        WHERE p.id = NEW.created_by
          AND p.deleted_at IS NULL;

        IF v_actor_hospital_id IS NULL
           OR v_actor_hospital_id <> NEW.hospital_id
           OR v_actor_role <> 'manager' THEN
            RAISE EXCEPTION 'campaign_sector_scope_created_by_invalid'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_mandatory_campaign_doctor_override()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_campaign_hospital_id UUID;
    v_doctor_hospital_id UUID;
    v_doctor_role public.user_role;
    v_actor_hospital_id UUID;
    v_actor_role public.user_role;
BEGIN
    SELECT c.hospital_id
    INTO v_campaign_hospital_id
    FROM public.mandatory_track_campaigns c
    WHERE c.id = NEW.campaign_id;

    SELECT p.hospital_id, p.role
    INTO v_doctor_hospital_id, v_doctor_role
    FROM public.profiles p
    WHERE p.id = NEW.doctor_id
      AND p.deleted_at IS NULL;

    IF v_campaign_hospital_id IS NULL
       OR v_campaign_hospital_id <> NEW.hospital_id
       OR v_doctor_hospital_id IS NULL
       OR v_doctor_hospital_id <> NEW.hospital_id
       OR v_doctor_role <> 'doctor' THEN
        RAISE EXCEPTION 'campaign_doctor_override_wrong_hospital_or_role'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.created_by IS NOT NULL THEN
        SELECT p.hospital_id, p.role
        INTO v_actor_hospital_id, v_actor_role
        FROM public.profiles p
        WHERE p.id = NEW.created_by
          AND p.deleted_at IS NULL;

        IF v_actor_hospital_id IS NULL
           OR v_actor_hospital_id <> NEW.hospital_id
           OR v_actor_role <> 'manager' THEN
            RAISE EXCEPTION 'campaign_doctor_override_created_by_invalid'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_mandatory_campaign_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_campaign_hospital_id UUID;
    v_campaign_status TEXT;
    v_activated_at TIMESTAMPTZ;
    v_doctor_hospital_id UUID;
    v_doctor_role public.user_role;
BEGIN
    SELECT c.hospital_id, c.status, c.activated_at
    INTO v_campaign_hospital_id, v_campaign_status, v_activated_at
    FROM public.mandatory_track_campaigns c
    WHERE c.id = NEW.campaign_id;

    SELECT p.hospital_id, p.role
    INTO v_doctor_hospital_id, v_doctor_role
    FROM public.profiles p
    WHERE p.id = NEW.doctor_id
      AND p.deleted_at IS NULL;

    IF v_campaign_hospital_id IS NULL
       OR v_campaign_hospital_id <> NEW.hospital_id
       OR v_doctor_hospital_id IS NULL
       OR v_doctor_hospital_id <> NEW.hospital_id
       OR v_doctor_role <> 'doctor' THEN
        RAISE EXCEPTION 'campaign_assignment_wrong_hospital_or_role'
            USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'INSERT' AND v_campaign_status <> 'active' THEN
        RAISE EXCEPTION 'campaign_assignment_requires_active_campaign'
            USING ERRCODE = '23514';
    END IF;

    IF v_campaign_status = 'active'
       AND v_activated_at IS NOT NULL
       AND NEW.entered_scope_at < v_activated_at THEN
        RAISE EXCEPTION 'campaign_assignment_before_activation'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_mandatory_campaign_assignment_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    RAISE EXCEPTION 'campaign_assignment_history_is_append_only'
        USING ERRCODE = '23514';
    RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_lesson_completion()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_lesson_track_id UUID;
    v_lesson_hospital_id UUID;
    v_required_score NUMERIC;
    v_doctor_hospital_id UUID;
    v_doctor_role public.user_role;
    v_attempt_profile_id UUID;
    v_attempt_lesson_id UUID;
    v_attempt_type public.question_type;
    v_attempt_score NUMERIC;
    v_attempt_completed_at TIMESTAMPTZ;
    v_has_post_test BOOLEAN;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'lesson_completions_are_append_only'
            USING ERRCODE = '23514';
    END IF;

    SELECT l.track_id, t.hospital_id, t.required_score
    INTO v_lesson_track_id, v_lesson_hospital_id, v_required_score
    FROM public.lessons l
    JOIN public.tracks t ON t.id = l.track_id
    WHERE l.id = NEW.lesson_id
      AND l.deleted_at IS NULL
      AND t.deleted_at IS NULL;

    SELECT p.hospital_id, p.role
    INTO v_doctor_hospital_id, v_doctor_role
    FROM public.profiles p
    WHERE p.id = NEW.doctor_id
      AND p.deleted_at IS NULL;

    IF v_lesson_hospital_id IS NULL
       OR v_lesson_hospital_id <> NEW.hospital_id
       OR v_doctor_hospital_id IS NULL
       OR v_doctor_hospital_id <> NEW.hospital_id
       OR v_doctor_role <> 'doctor' THEN
        RAISE EXCEPTION 'lesson_completion_wrong_hospital_or_role'
            USING ERRCODE = '23514';
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.questions q
        WHERE q.lesson_id = NEW.lesson_id
          AND q.type = 'post'
          AND q.deleted_at IS NULL
    )
    INTO v_has_post_test;

    IF NEW.completion_method = 'lesson_marker' AND v_has_post_test THEN
        RAISE EXCEPTION 'lesson_marker_requires_lesson_without_post_test'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.completion_method = 'post_test' THEN
        SELECT ta.profile_id, ta.lesson_id, ta.type, ta.score, ta.completed_at
        INTO v_attempt_profile_id, v_attempt_lesson_id, v_attempt_type,
             v_attempt_score, v_attempt_completed_at
        FROM public.test_attempts ta
        WHERE ta.id = NEW.test_attempt_id;

        IF v_attempt_profile_id IS NULL
           OR v_attempt_profile_id <> NEW.doctor_id
           OR v_attempt_lesson_id <> NEW.lesson_id
           OR v_attempt_type <> 'post'
           OR v_attempt_completed_at IS NULL
           OR (v_required_score IS NOT NULL AND v_attempt_score < v_required_score) THEN
            RAISE EXCEPTION 'lesson_completion_post_test_not_approved'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mandatory_track_campaigns_validate_tenant
    ON public.mandatory_track_campaigns;
CREATE TRIGGER mandatory_track_campaigns_validate_tenant
    BEFORE INSERT OR UPDATE ON public.mandatory_track_campaigns
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_mandatory_campaign_tenant();

DROP TRIGGER IF EXISTS mandatory_campaign_team_scopes_validate_tenant
    ON public.mandatory_campaign_team_scopes;
CREATE TRIGGER mandatory_campaign_team_scopes_validate_tenant
    BEFORE INSERT OR UPDATE ON public.mandatory_campaign_team_scopes
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_mandatory_campaign_team_scope();

DROP TRIGGER IF EXISTS mandatory_campaign_sector_scopes_validate_tenant
    ON public.mandatory_campaign_sector_scopes;
CREATE TRIGGER mandatory_campaign_sector_scopes_validate_tenant
    BEFORE INSERT OR UPDATE ON public.mandatory_campaign_sector_scopes
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_mandatory_campaign_sector_scope();

DROP TRIGGER IF EXISTS mandatory_campaign_doctor_overrides_validate_tenant
    ON public.mandatory_campaign_doctor_overrides;
CREATE TRIGGER mandatory_campaign_doctor_overrides_validate_tenant
    BEFORE INSERT OR UPDATE ON public.mandatory_campaign_doctor_overrides
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_mandatory_campaign_doctor_override();

DROP TRIGGER IF EXISTS mandatory_campaign_assignments_validate_tenant
    ON public.mandatory_campaign_assignments;
CREATE TRIGGER mandatory_campaign_assignments_validate_tenant
    BEFORE INSERT OR UPDATE ON public.mandatory_campaign_assignments
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_mandatory_campaign_assignment();

DROP TRIGGER IF EXISTS mandatory_campaign_assignments_prevent_delete
    ON public.mandatory_campaign_assignments;
CREATE TRIGGER mandatory_campaign_assignments_prevent_delete
    BEFORE DELETE ON public.mandatory_campaign_assignments
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_mandatory_campaign_assignment_delete();

DROP TRIGGER IF EXISTS lesson_completions_validate_tenant_and_result
    ON public.lesson_completions;
CREATE TRIGGER lesson_completions_validate_tenant_and_result
    BEFORE INSERT OR UPDATE OR DELETE ON public.lesson_completions
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_lesson_completion();

-- Avoid recursive RLS evaluation between campaign and assignment policies.
-- The function has no user-controlled table or column names and only returns
-- whether the authenticated doctor has a current assignment in an active
-- campaign belonging to the current hospital.
CREATE OR REPLACE FUNCTION public.doctor_has_active_campaign_assignment(
    p_campaign_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.mandatory_campaign_assignments a
        JOIN public.mandatory_track_campaigns c ON c.id = a.campaign_id
        JOIN public.profiles p ON p.id = a.doctor_id
        WHERE a.campaign_id = p_campaign_id
          AND a.doctor_id = (SELECT auth.uid())
          AND a.hospital_id = (SELECT public.user_hospital_id())
          AND a.exited_scope_at IS NULL
          AND c.hospital_id = (SELECT public.user_hospital_id())
          AND c.status = 'active'
          AND p.hospital_id = (SELECT public.user_hospital_id())
          AND p.role = 'doctor'
          AND p.deleted_at IS NULL
    );
$$;

REVOKE EXECUTE ON FUNCTION public.doctor_has_active_campaign_assignment(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.doctor_has_active_campaign_assignment(UUID) TO authenticated;

DROP TRIGGER IF EXISTS mandatory_track_campaigns_updated_at
    ON public.mandatory_track_campaigns;
CREATE TRIGGER mandatory_track_campaigns_updated_at
    BEFORE UPDATE ON public.mandatory_track_campaigns
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS mandatory_campaign_doctor_overrides_updated_at
    ON public.mandatory_campaign_doctor_overrides;
CREATE TRIGGER mandatory_campaign_doctor_overrides_updated_at
    BEFORE UPDATE ON public.mandatory_campaign_doctor_overrides
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- ============================================================================
-- ROW LEVEL SECURITY
-- ============================================================================

ALTER TABLE public.mandatory_track_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mandatory_campaign_team_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mandatory_campaign_sector_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mandatory_campaign_doctor_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mandatory_campaign_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_completions ENABLE ROW LEVEL SECURITY;

CREATE POLICY mandatory_track_campaigns_select
    ON public.mandatory_track_campaigns FOR SELECT
    TO authenticated
    USING (
        (
            hospital_id = (SELECT public.user_hospital_id())
            AND (SELECT public.is_manager())
        )
        OR (
            hospital_id = (SELECT public.user_hospital_id())
            AND status = 'active'
            AND public.doctor_has_active_campaign_assignment(id)
        )
    );

CREATE POLICY mandatory_campaign_team_scopes_select
    ON public.mandatory_campaign_team_scopes FOR SELECT
    TO authenticated
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY mandatory_campaign_sector_scopes_select
    ON public.mandatory_campaign_sector_scopes FOR SELECT
    TO authenticated
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY mandatory_campaign_doctor_overrides_select
    ON public.mandatory_campaign_doctor_overrides FOR SELECT
    TO authenticated
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY mandatory_campaign_assignments_select
    ON public.mandatory_campaign_assignments FOR SELECT
    TO authenticated
    USING (
        (
            hospital_id = (SELECT public.user_hospital_id())
            AND (SELECT public.is_manager())
        )
        OR (
            hospital_id = (SELECT public.user_hospital_id())
            AND doctor_id = (SELECT auth.uid())
            AND public.doctor_has_active_campaign_assignment(campaign_id)
        )
    );

CREATE POLICY lesson_completions_select
    ON public.lesson_completions FOR SELECT
    TO authenticated
    USING (
        (
            hospital_id = (SELECT public.user_hospital_id())
            AND (SELECT public.is_manager())
        )
        OR (
            hospital_id = (SELECT public.user_hospital_id())
            AND doctor_id = (SELECT auth.uid())
        )
    );

-- New tables must be read-only to authenticated clients. Trusted backend RPCs
-- use service_role, which bypasses RLS and receives the explicit grants below.
REVOKE INSERT, UPDATE, DELETE
    ON public.mandatory_track_campaigns,
       public.mandatory_campaign_team_scopes,
       public.mandatory_campaign_sector_scopes,
       public.mandatory_campaign_doctor_overrides,
       public.mandatory_campaign_assignments,
       public.lesson_completions
    FROM authenticated;

REVOKE ALL
    ON public.mandatory_track_campaigns,
       public.mandatory_campaign_team_scopes,
       public.mandatory_campaign_sector_scopes,
       public.mandatory_campaign_doctor_overrides,
       public.mandatory_campaign_assignments,
       public.lesson_completions
    FROM anon;

GRANT SELECT
    ON public.mandatory_track_campaigns,
       public.mandatory_campaign_team_scopes,
       public.mandatory_campaign_sector_scopes,
       public.mandatory_campaign_doctor_overrides,
       public.mandatory_campaign_assignments,
       public.lesson_completions
    TO authenticated;

GRANT ALL
    ON public.mandatory_track_campaigns,
       public.mandatory_campaign_team_scopes,
       public.mandatory_campaign_sector_scopes,
       public.mandatory_campaign_doctor_overrides,
       public.mandatory_campaign_assignments,
       public.lesson_completions
    TO service_role;

COMMENT ON TABLE public.mandatory_track_campaigns IS
    'Hospital-scoped mandatory learning campaigns, separate from track content';
COMMENT ON TABLE public.mandatory_campaign_assignments IS
    'Materialized campaign scope history for doctors';
COMMENT ON TABLE public.lesson_completions IS
    'Append-only completion records for mandatory learning lessons';
