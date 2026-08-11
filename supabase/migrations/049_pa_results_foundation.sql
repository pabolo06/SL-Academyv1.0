-- PA operational results foundation.
-- This migration creates only the persistent schema and integrity boundaries.
-- No operational, campaign, T0, or seed data is inserted here.

-- PostgreSQL requires a unique referenced key for tenant-aware composite FKs.
-- These indexes are redundant with the existing UUID primary keys by design:
-- they let the new domain prove that an ID and its hospital belong together.
CREATE UNIQUE INDEX IF NOT EXISTS hospital_sectors_id_hospital_uidx
    ON public.hospital_sectors (id, hospital_id);

CREATE UNIQUE INDEX IF NOT EXISTS mandatory_track_campaigns_id_hospital_uidx
    ON public.mandatory_track_campaigns (id, hospital_id);

-- ============================================================================
-- TABLES
-- ============================================================================

CREATE TABLE public.pa_insurance_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL
        REFERENCES public.hospitals(id) ON DELETE RESTRICT,
    display_name TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_by UUID NOT NULL
        REFERENCES public.profiles(id) ON DELETE RESTRICT,
    updated_by UUID NOT NULL
        REFERENCES public.profiles(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pa_insurance_plans_display_name_not_blank
        CHECK (btrim(display_name) <> ''),
    CONSTRAINT pa_insurance_plans_id_hospital_key
        UNIQUE (id, hospital_id)
);

CREATE UNIQUE INDEX pa_insurance_plans_name_uidx
    ON public.pa_insurance_plans (hospital_id, lower(btrim(display_name)));

CREATE INDEX pa_insurance_plans_hospital_status_name_idx
    ON public.pa_insurance_plans (hospital_id, is_active, display_name);

CREATE TABLE public.pa_operational_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL
        REFERENCES public.hospitals(id) ON DELETE RESTRICT,
    sector_id UUID NOT NULL,
    competence_month DATE NOT NULL,
    insurance_plan_id UUID NOT NULL,
    current_version_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pa_operational_entries_context_uidx
        UNIQUE (hospital_id, sector_id, competence_month, insurance_plan_id),
    CONSTRAINT pa_operational_entries_id_hospital_key
        UNIQUE (id, hospital_id),
    CONSTRAINT pa_operational_entries_competence_month_first_day
        CHECK (competence_month = date_trunc('month', competence_month)::date),
    CONSTRAINT pa_operational_entries_sector_tenant_fkey
        FOREIGN KEY (sector_id, hospital_id)
        REFERENCES public.hospital_sectors(id, hospital_id)
        ON DELETE RESTRICT,
    CONSTRAINT pa_operational_entries_plan_tenant_fkey
        FOREIGN KEY (insurance_plan_id, hospital_id)
        REFERENCES public.pa_insurance_plans(id, hospital_id)
        ON DELETE RESTRICT
);

CREATE INDEX pa_operational_entries_hospital_sector_plan_month_idx
    ON public.pa_operational_entries
        (hospital_id, sector_id, insurance_plan_id, competence_month);

CREATE INDEX pa_operational_entries_current_version_idx
    ON public.pa_operational_entries (hospital_id, current_version_id)
    WHERE current_version_id IS NOT NULL;

CREATE TABLE public.pa_operational_entry_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL
        REFERENCES public.hospitals(id) ON DELETE RESTRICT,
    entry_id UUID NOT NULL,
    previous_version_id UUID,
    version_type TEXT NOT NULL,
    status TEXT NOT NULL,
    pa_visits INTEGER NOT NULL,
    pa_originated_admissions INTEGER NOT NULL,
    ward_originated_requests INTEGER NOT NULL,
    ward_denials INTEGER NOT NULL,
    icu_originated_requests INTEGER NOT NULL,
    icu_as_ward_cases INTEGER NOT NULL,
    reason TEXT,
    created_by UUID NOT NULL
        REFERENCES public.profiles(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pa_operational_entry_versions_entry_tenant_fkey
        FOREIGN KEY (entry_id, hospital_id)
        REFERENCES public.pa_operational_entries(id, hospital_id)
        ON DELETE RESTRICT,
    CONSTRAINT pa_operational_entry_versions_previous_tenant_fkey
        FOREIGN KEY (previous_version_id, hospital_id, entry_id)
        REFERENCES public.pa_operational_entry_versions(id, hospital_id, entry_id)
        ON DELETE RESTRICT,
    CONSTRAINT pa_operational_entry_versions_id_hospital_entry_key
        UNIQUE (id, hospital_id, entry_id),
    CONSTRAINT pa_operational_entry_versions_type_status_check
        CHECK (
            (version_type = 'void' AND status = 'void')
            OR (
                version_type IN ('initial', 'correction', 'reopen')
                AND status = 'active'
            )
        ),
    CONSTRAINT pa_operational_entry_versions_reason_check
        CHECK (
            (version_type = 'initial' AND reason IS NULL)
            OR (
                version_type IN ('correction', 'void', 'reopen')
                AND reason IS NOT NULL
                AND btrim(reason) <> ''
            )
        ),
    CONSTRAINT pa_operational_entry_versions_non_negative_check
        CHECK (
            pa_visits >= 0
            AND pa_originated_admissions >= 0
            AND ward_originated_requests >= 0
            AND ward_denials >= 0
            AND icu_originated_requests >= 0
            AND icu_as_ward_cases >= 0
        ),
    CONSTRAINT pa_operational_entry_versions_counter_relationships_check
        CHECK (
            pa_originated_admissions <= pa_visits
            AND ward_denials <= ward_originated_requests
            AND icu_as_ward_cases <= icu_originated_requests
        )
);

CREATE INDEX pa_operational_entry_versions_hospital_entry_created_idx
    ON public.pa_operational_entry_versions (hospital_id, entry_id, created_at DESC);

CREATE INDEX pa_operational_entry_versions_hospital_entry_status_type_idx
    ON public.pa_operational_entry_versions
        (hospital_id, entry_id, status, version_type);

CREATE INDEX pa_operational_entry_versions_hospital_previous_idx
    ON public.pa_operational_entry_versions (hospital_id, previous_version_id);

CREATE INDEX pa_operational_entry_versions_hospital_entry_id_idx
    ON public.pa_operational_entry_versions (hospital_id, entry_id, id);

CREATE UNIQUE INDEX pa_operational_entry_versions_previous_version_uidx
    ON public.pa_operational_entry_versions (hospital_id, entry_id, previous_version_id)
    WHERE previous_version_id IS NOT NULL;

ALTER TABLE public.pa_operational_entries
    ADD CONSTRAINT pa_operational_entries_current_version_tenant_fkey
    FOREIGN KEY (current_version_id, hospital_id, id)
    REFERENCES public.pa_operational_entry_versions(id, hospital_id, entry_id)
    ON DELETE RESTRICT;

CREATE TABLE public.pa_campaign_sector_t0 (
    hospital_id UUID NOT NULL
        REFERENCES public.hospitals(id) ON DELETE RESTRICT,
    campaign_id UUID NOT NULL,
    sector_id UUID NOT NULL,
    effective_at TIMESTAMPTZ NOT NULL,
    fixed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    eligible_count INTEGER NOT NULL,
    completed_count INTEGER NOT NULL,
    adherence_percentage NUMERIC(12, 6) NOT NULL,
    CONSTRAINT pa_campaign_sector_t0_pkey
        PRIMARY KEY (hospital_id, campaign_id, sector_id),
    CONSTRAINT pa_campaign_sector_t0_campaign_tenant_fkey
        FOREIGN KEY (campaign_id, hospital_id)
        REFERENCES public.mandatory_track_campaigns(id, hospital_id)
        ON DELETE RESTRICT,
    CONSTRAINT pa_campaign_sector_t0_sector_tenant_fkey
        FOREIGN KEY (sector_id, hospital_id)
        REFERENCES public.hospital_sectors(id, hospital_id)
        ON DELETE RESTRICT,
    CONSTRAINT pa_campaign_sector_t0_counts_check
        CHECK (eligible_count >= 0 AND completed_count >= 0 AND completed_count <= eligible_count),
    CONSTRAINT pa_campaign_sector_t0_adherence_check
        CHECK (adherence_percentage >= 70 AND adherence_percentage <= 100)
);

CREATE INDEX pa_campaign_sector_t0_hospital_sector_effective_idx
    ON public.pa_campaign_sector_t0 (hospital_id, sector_id, effective_at);

-- ============================================================================
-- INTEGRITY FUNCTIONS AND TRIGGERS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_pa_insurance_plans_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
BEGIN
    IF NEW.hospital_id IS DISTINCT FROM OLD.hospital_id
       OR NEW.display_name IS DISTINCT FROM OLD.display_name
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'PA insurance plan identity fields are immutable';
    END IF;

    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_pa_operational_entries_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_pa_insurance_plan_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
DECLARE
    profile_hospital_id UUID;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.hospitals h
        WHERE h.id = NEW.hospital_id
    ) THEN
        RAISE EXCEPTION 'PA insurance plan hospital does not exist';
    END IF;

    FOREACH profile_hospital_id IN ARRAY ARRAY[NEW.created_by, NEW.updated_by]
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM public.profiles p
            WHERE p.id = profile_hospital_id
              AND p.hospital_id = NEW.hospital_id
        ) THEN
            RAISE EXCEPTION 'PA insurance plan actor must belong to its hospital';
        END IF;
    END LOOP;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_pa_context_tenant_and_month()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
DECLARE
    hospital_timezone TEXT;
BEGIN
    SELECT h.timezone
    INTO hospital_timezone
    FROM public.hospitals h
    WHERE h.id = NEW.hospital_id;

    IF hospital_timezone IS NULL THEN
        RAISE EXCEPTION 'PA operational entry hospital does not exist';
    END IF;

    IF NEW.competence_month <> date_trunc('month', NEW.competence_month)::date THEN
        RAISE EXCEPTION 'PA competence_month must be the first day of a month';
    END IF;

    IF NEW.competence_month >
       date_trunc('month', now() AT TIME ZONE hospital_timezone)::date THEN
        RAISE EXCEPTION 'PA competence_month cannot be in the future';
    END IF;

    IF TG_OP = 'UPDATE'
       AND (
           NEW.hospital_id IS DISTINCT FROM OLD.hospital_id
           OR NEW.sector_id IS DISTINCT FROM OLD.sector_id
           OR NEW.competence_month IS DISTINCT FROM OLD.competence_month
           OR NEW.insurance_plan_id IS DISTINCT FROM OLD.insurance_plan_id
       ) THEN
        RAISE EXCEPTION 'PA operational entry context fields are immutable';
    END IF;

    IF NEW.current_version_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1
           FROM public.pa_operational_entry_versions v
           WHERE v.id = NEW.current_version_id
             AND v.hospital_id = NEW.hospital_id
             AND v.entry_id = NEW.id
             AND v.status = 'active'
       ) THEN
        RAISE EXCEPTION 'PA current version must be active and belong to the entry';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_pa_version_counters()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
BEGIN
    IF NEW.pa_visits < 0
       OR NEW.pa_originated_admissions < 0
       OR NEW.ward_originated_requests < 0
       OR NEW.ward_denials < 0
       OR NEW.icu_originated_requests < 0
       OR NEW.icu_as_ward_cases < 0 THEN
        RAISE EXCEPTION 'PA counters cannot be negative';
    END IF;

    IF NEW.pa_originated_admissions > NEW.pa_visits
       OR NEW.ward_denials > NEW.ward_originated_requests
       OR NEW.icu_as_ward_cases > NEW.icu_originated_requests THEN
        RAISE EXCEPTION 'PA counter relationships are invalid';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_pa_version_tenant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
DECLARE
    profile_hospital_id UUID;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.pa_operational_entries e
        WHERE e.id = NEW.entry_id
          AND e.hospital_id = NEW.hospital_id
    ) THEN
        RAISE EXCEPTION 'PA version entry does not belong to its hospital';
    END IF;

    SELECT p.hospital_id
    INTO profile_hospital_id
    FROM public.profiles p
    WHERE p.id = NEW.created_by;

    IF profile_hospital_id IS DISTINCT FROM NEW.hospital_id THEN
        RAISE EXCEPTION 'PA version actor must belong to its hospital';
    END IF;

    IF NEW.previous_version_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1
           FROM public.pa_operational_entry_versions previous_version
           WHERE previous_version.id = NEW.previous_version_id
             AND previous_version.hospital_id = NEW.hospital_id
             AND previous_version.entry_id = NEW.entry_id
       ) THEN
        RAISE EXCEPTION 'PA previous version must belong to the same entry and hospital';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_pa_version_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
DECLARE
    current_version_id UUID;
    previous_status TEXT;
    has_existing_version BOOLEAN;
BEGIN
    SELECT e.current_version_id
    INTO current_version_id
    FROM public.pa_operational_entries e
    WHERE e.id = NEW.entry_id
      AND e.hospital_id = NEW.hospital_id
    FOR UPDATE;

    SELECT EXISTS (
        SELECT 1
        FROM public.pa_operational_entry_versions v
        WHERE v.entry_id = NEW.entry_id
          AND v.hospital_id = NEW.hospital_id
    )
    INTO has_existing_version;

    IF NEW.previous_version_id IS NOT NULL THEN
        SELECT v.status
        INTO previous_status
        FROM public.pa_operational_entry_versions v
        WHERE v.id = NEW.previous_version_id
          AND v.hospital_id = NEW.hospital_id
          AND v.entry_id = NEW.entry_id;
    END IF;

    IF NEW.version_type = 'initial' THEN
        IF NEW.previous_version_id IS NOT NULL
           OR NEW.reason IS NOT NULL
           OR current_version_id IS NOT NULL
           OR has_existing_version THEN
            RAISE EXCEPTION 'PA initial version must be the first active version';
        END IF;
    ELSIF NEW.version_type = 'correction' THEN
        IF NEW.previous_version_id IS NULL
           OR previous_status <> 'active'
           OR current_version_id IS DISTINCT FROM NEW.previous_version_id
           OR NEW.status <> 'active' THEN
            RAISE EXCEPTION 'PA correction must follow the current active version';
        END IF;
    ELSIF NEW.version_type = 'void' THEN
        IF NEW.previous_version_id IS NULL
           OR previous_status <> 'active'
           OR current_version_id IS DISTINCT FROM NEW.previous_version_id
           OR NEW.status <> 'void' THEN
            RAISE EXCEPTION 'PA void must follow the current active version';
        END IF;
    ELSIF NEW.version_type = 'reopen' THEN
        IF NEW.previous_version_id IS NULL
           OR previous_status <> 'void'
           OR current_version_id IS NOT NULL
           OR NEW.status <> 'active' THEN
            RAISE EXCEPTION 'PA reopen must follow a void version';
        END IF;
    ELSE
        RAISE EXCEPTION 'PA version type is invalid';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_pa_version_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
BEGIN
    RAISE EXCEPTION 'PA operational entry versions are append-only';
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_pa_t0_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
BEGIN
    RAISE EXCEPTION 'PA T0 snapshots are immutable';
END;
$$;

DROP TRIGGER IF EXISTS pa_insurance_plans_updated_at ON public.pa_insurance_plans;
CREATE TRIGGER pa_insurance_plans_updated_at
    BEFORE UPDATE ON public.pa_insurance_plans
    FOR EACH ROW
    EXECUTE FUNCTION public.set_pa_insurance_plans_updated_at();

DROP TRIGGER IF EXISTS pa_insurance_plans_tenant_validation ON public.pa_insurance_plans;
CREATE TRIGGER pa_insurance_plans_tenant_validation
    BEFORE INSERT OR UPDATE ON public.pa_insurance_plans
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_pa_insurance_plan_tenant();

DROP TRIGGER IF EXISTS pa_operational_entries_updated_at ON public.pa_operational_entries;
CREATE TRIGGER pa_operational_entries_updated_at
    BEFORE UPDATE OF current_version_id ON public.pa_operational_entries
    FOR EACH ROW
    EXECUTE FUNCTION public.set_pa_operational_entries_updated_at();

DROP TRIGGER IF EXISTS pa_operational_entries_validation ON public.pa_operational_entries;
CREATE TRIGGER pa_operational_entries_validation
    BEFORE INSERT OR UPDATE ON public.pa_operational_entries
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_pa_context_tenant_and_month();

DROP TRIGGER IF EXISTS pa_operational_entry_versions_counters ON public.pa_operational_entry_versions;
CREATE TRIGGER pa_operational_entry_versions_counters
    BEFORE INSERT ON public.pa_operational_entry_versions
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_pa_version_counters();

DROP TRIGGER IF EXISTS pa_operational_entry_versions_tenant ON public.pa_operational_entry_versions;
CREATE TRIGGER pa_operational_entry_versions_tenant
    BEFORE INSERT ON public.pa_operational_entry_versions
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_pa_version_tenant();

DROP TRIGGER IF EXISTS pa_operational_entry_versions_transition
    ON public.pa_operational_entry_versions;
CREATE TRIGGER pa_operational_entry_versions_transition
    BEFORE INSERT ON public.pa_operational_entry_versions
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_pa_version_transition();

DROP TRIGGER IF EXISTS pa_operational_entry_versions_immutable
    ON public.pa_operational_entry_versions;
CREATE TRIGGER pa_operational_entry_versions_immutable
    BEFORE UPDATE OR DELETE ON public.pa_operational_entry_versions
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_pa_version_mutation();

DROP TRIGGER IF EXISTS pa_campaign_sector_t0_immutable ON public.pa_campaign_sector_t0;
CREATE TRIGGER pa_campaign_sector_t0_immutable
    BEFORE UPDATE OR DELETE ON public.pa_campaign_sector_t0
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_pa_t0_mutation();

-- ============================================================================
-- AUTHENTICATED MUTATION RPCs
-- ============================================================================
-- These procedures are the only application write path for the PA domain.
-- They derive the actor and tenant from the authenticated session instead of
-- accepting either value from the caller.

CREATE OR REPLACE FUNCTION public.create_pa_insurance_plan(
    p_display_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_actor_id UUID := auth.uid();
    v_hospital_id UUID := public.user_hospital_id();
    v_plan public.pa_insurance_plans;
BEGIN
    IF v_actor_id IS NULL OR v_hospital_id IS NULL OR NOT public.is_manager() THEN
        RAISE EXCEPTION 'pa_manager_required' USING ERRCODE = '42501';
    END IF;

    IF p_display_name IS NULL
       OR btrim(p_display_name) = ''
       OR char_length(btrim(p_display_name)) > 120 THEN
        RAISE EXCEPTION 'pa_insurance_plan_name_invalid' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.pa_insurance_plans (
        hospital_id, display_name, is_active, created_by, updated_by
    )
    VALUES (
        v_hospital_id, p_display_name, true, v_actor_id, v_actor_id
    )
    RETURNING * INTO v_plan;

    RETURN to_jsonb(v_plan);
EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION 'pa_insurance_plan_duplicate' USING ERRCODE = '23505';
END;
$$;

CREATE OR REPLACE FUNCTION public.update_pa_insurance_plan_status(
    p_plan_id UUID,
    p_is_active BOOLEAN,
    p_campaign_id UUID DEFAULT NULL,
    p_sector_id UUID DEFAULT NULL,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_actor_id UUID := auth.uid();
    v_hospital_id UUID := public.user_hospital_id();
    v_plan public.pa_insurance_plans;
BEGIN
    IF v_actor_id IS NULL OR v_hospital_id IS NULL OR NOT public.is_manager() THEN
        RAISE EXCEPTION 'pa_manager_required' USING ERRCODE = '42501';
    END IF;

    IF p_reason IS NULL
       OR char_length(btrim(p_reason)) < 3
       OR char_length(btrim(p_reason)) > 500 THEN
        RAISE EXCEPTION 'pa_status_reason_invalid' USING ERRCODE = '22023';
    END IF;

    SELECT *
    INTO v_plan
    FROM public.pa_insurance_plans
    WHERE id = p_plan_id
      AND hospital_id = v_hospital_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'pa_insurance_plan_not_found' USING ERRCODE = 'P0002';
    END IF;

    IF p_is_active AND (
        p_campaign_id IS NULL OR p_sector_id IS NULL
        OR NOT EXISTS (
            SELECT 1
            FROM public.mandatory_track_campaigns c
            WHERE c.id = p_campaign_id
              AND c.hospital_id = v_hospital_id
              AND c.status = 'active'
        )
        OR NOT EXISTS (
            SELECT 1
            FROM public.hospital_sectors s
            WHERE s.id = p_sector_id
              AND s.hospital_id = v_hospital_id
              AND s.is_active
        )
    ) THEN
        RAISE EXCEPTION 'pa_reactivation_context_invalid' USING ERRCODE = '22023';
    END IF;

    UPDATE public.pa_insurance_plans
    SET is_active = p_is_active,
        updated_by = v_actor_id
    WHERE id = p_plan_id
      AND hospital_id = v_hospital_id
    RETURNING * INTO v_plan;

    RETURN jsonb_build_object(
        'id', v_plan.id,
        'is_active', v_plan.is_active,
        'updated_at', v_plan.updated_at
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_pa_operational_entry(
    p_sector_id UUID,
    p_insurance_plan_id UUID,
    p_competence_month DATE,
    p_pa_visits INTEGER,
    p_pa_originated_admissions INTEGER,
    p_ward_originated_requests INTEGER,
    p_ward_denials INTEGER,
    p_icu_originated_requests INTEGER,
    p_icu_as_ward_cases INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_actor_id UUID := auth.uid();
    v_hospital_id UUID := public.user_hospital_id();
    v_entry public.pa_operational_entries;
    v_version public.pa_operational_entry_versions;
BEGIN
    IF v_actor_id IS NULL OR v_hospital_id IS NULL OR NOT public.is_manager() THEN
        RAISE EXCEPTION 'pa_manager_required' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.hospital_sectors s
        WHERE s.id = p_sector_id
          AND s.hospital_id = v_hospital_id
          AND s.is_active
    ) OR NOT EXISTS (
        SELECT 1
        FROM public.pa_insurance_plans ip
        WHERE ip.id = p_insurance_plan_id
          AND ip.hospital_id = v_hospital_id
          AND ip.is_active
    ) THEN
        RAISE EXCEPTION 'pa_entry_context_invalid' USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.pa_operational_entries (
        hospital_id, sector_id, competence_month, insurance_plan_id
    )
    VALUES (
        v_hospital_id, p_sector_id, p_competence_month, p_insurance_plan_id
    )
    RETURNING * INTO v_entry;

    INSERT INTO public.pa_operational_entry_versions (
        hospital_id, entry_id, previous_version_id, version_type, status,
        pa_visits, pa_originated_admissions, ward_originated_requests,
        ward_denials, icu_originated_requests, icu_as_ward_cases,
        reason, created_by
    )
    VALUES (
        v_hospital_id, v_entry.id, NULL, 'initial', 'active',
        p_pa_visits, p_pa_originated_admissions, p_ward_originated_requests,
        p_ward_denials, p_icu_originated_requests, p_icu_as_ward_cases,
        NULL, v_actor_id
    )
    RETURNING * INTO v_version;

    UPDATE public.pa_operational_entries
    SET current_version_id = v_version.id
    WHERE id = v_entry.id
      AND hospital_id = v_hospital_id
    RETURNING * INTO v_entry;

    RETURN jsonb_build_object(
        'entry_id', v_entry.id,
        'version_id', v_version.id,
        'version_type', v_version.version_type,
        'status', v_version.status,
        'sector_id', v_entry.sector_id,
        'insurance_plan_id', v_entry.insurance_plan_id,
        'competence_month', v_entry.competence_month,
        'previous_version_id', v_version.previous_version_id,
        'pa_visits', v_version.pa_visits,
        'pa_originated_admissions', v_version.pa_originated_admissions,
        'ward_originated_requests', v_version.ward_originated_requests,
        'ward_denials', v_version.ward_denials,
        'icu_originated_requests', v_version.icu_originated_requests,
        'icu_as_ward_cases', v_version.icu_as_ward_cases,
        'created_by', v_version.created_by,
        'created_at', v_version.created_at
    );
EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION 'pa_operational_entry_duplicate' USING ERRCODE = '23505';
END;
$$;

CREATE OR REPLACE FUNCTION public.correct_pa_operational_entry(
    p_entry_id UUID,
    p_expected_version_id UUID,
    p_pa_visits INTEGER,
    p_pa_originated_admissions INTEGER,
    p_ward_originated_requests INTEGER,
    p_ward_denials INTEGER,
    p_icu_originated_requests INTEGER,
    p_icu_as_ward_cases INTEGER,
    p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_actor_id UUID := auth.uid();
    v_hospital_id UUID := public.user_hospital_id();
    v_entry public.pa_operational_entries;
    v_version public.pa_operational_entry_versions;
BEGIN
    IF v_actor_id IS NULL OR v_hospital_id IS NULL OR NOT public.is_manager() THEN
        RAISE EXCEPTION 'pa_manager_required' USING ERRCODE = '42501';
    END IF;
    IF p_reason IS NULL
       OR char_length(btrim(p_reason)) < 3
       OR char_length(btrim(p_reason)) > 500 THEN
        RAISE EXCEPTION 'pa_reason_invalid' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_entry
    FROM public.pa_operational_entries
    WHERE id = p_entry_id AND hospital_id = v_hospital_id
    FOR UPDATE;
    IF NOT FOUND OR v_entry.current_version_id IS DISTINCT FROM p_expected_version_id THEN
        RAISE EXCEPTION 'pa_expected_version_conflict' USING ERRCODE = '40001';
    END IF;

    INSERT INTO public.pa_operational_entry_versions (
        hospital_id, entry_id, previous_version_id, version_type, status,
        pa_visits, pa_originated_admissions, ward_originated_requests,
        ward_denials, icu_originated_requests, icu_as_ward_cases,
        reason, created_by
    )
    VALUES (
        v_hospital_id, v_entry.id, p_expected_version_id, 'correction', 'active',
        p_pa_visits, p_pa_originated_admissions, p_ward_originated_requests,
        p_ward_denials, p_icu_originated_requests, p_icu_as_ward_cases,
        p_reason, v_actor_id
    )
    RETURNING * INTO v_version;

    UPDATE public.pa_operational_entries
    SET current_version_id = v_version.id
    WHERE id = v_entry.id AND hospital_id = v_hospital_id;

    RETURN to_jsonb(v_version) || jsonb_build_object('entry_id', v_entry.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.void_pa_operational_entry(
    p_entry_id UUID,
    p_expected_version_id UUID,
    p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_actor_id UUID := auth.uid();
    v_hospital_id UUID := public.user_hospital_id();
    v_entry public.pa_operational_entries;
    v_current public.pa_operational_entry_versions;
    v_version public.pa_operational_entry_versions;
BEGIN
    IF v_actor_id IS NULL OR v_hospital_id IS NULL OR NOT public.is_manager() THEN
        RAISE EXCEPTION 'pa_manager_required' USING ERRCODE = '42501';
    END IF;
    IF p_reason IS NULL
       OR char_length(btrim(p_reason)) < 3
       OR char_length(btrim(p_reason)) > 500 THEN
        RAISE EXCEPTION 'pa_reason_invalid' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_entry
    FROM public.pa_operational_entries
    WHERE id = p_entry_id AND hospital_id = v_hospital_id
    FOR UPDATE;
    IF NOT FOUND OR v_entry.current_version_id IS DISTINCT FROM p_expected_version_id THEN
        RAISE EXCEPTION 'pa_expected_version_conflict' USING ERRCODE = '40001';
    END IF;

    SELECT * INTO v_current
    FROM public.pa_operational_entry_versions
    WHERE id = p_expected_version_id
      AND entry_id = v_entry.id
      AND hospital_id = v_hospital_id;

    INSERT INTO public.pa_operational_entry_versions (
        hospital_id, entry_id, previous_version_id, version_type, status,
        pa_visits, pa_originated_admissions, ward_originated_requests,
        ward_denials, icu_originated_requests, icu_as_ward_cases,
        reason, created_by
    )
    VALUES (
        v_hospital_id, v_entry.id, p_expected_version_id, 'void', 'void',
        v_current.pa_visits, v_current.pa_originated_admissions,
        v_current.ward_originated_requests, v_current.ward_denials,
        v_current.icu_originated_requests, v_current.icu_as_ward_cases,
        p_reason, v_actor_id
    )
    RETURNING * INTO v_version;

    UPDATE public.pa_operational_entries
    SET current_version_id = NULL
    WHERE id = v_entry.id AND hospital_id = v_hospital_id;

    RETURN to_jsonb(v_version) || jsonb_build_object('entry_id', v_entry.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.reopen_pa_operational_entry(
    p_entry_id UUID,
    p_expected_version_id UUID,
    p_pa_visits INTEGER,
    p_pa_originated_admissions INTEGER,
    p_ward_originated_requests INTEGER,
    p_ward_denials INTEGER,
    p_icu_originated_requests INTEGER,
    p_icu_as_ward_cases INTEGER,
    p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_actor_id UUID := auth.uid();
    v_hospital_id UUID := public.user_hospital_id();
    v_entry public.pa_operational_entries;
    v_expected public.pa_operational_entry_versions;
    v_version public.pa_operational_entry_versions;
BEGIN
    IF v_actor_id IS NULL OR v_hospital_id IS NULL OR NOT public.is_manager() THEN
        RAISE EXCEPTION 'pa_manager_required' USING ERRCODE = '42501';
    END IF;
    IF p_reason IS NULL
       OR char_length(btrim(p_reason)) < 3
       OR char_length(btrim(p_reason)) > 500 THEN
        RAISE EXCEPTION 'pa_reason_invalid' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_entry
    FROM public.pa_operational_entries
    WHERE id = p_entry_id AND hospital_id = v_hospital_id
    FOR UPDATE;
    IF NOT FOUND OR v_entry.current_version_id IS NOT NULL THEN
        RAISE EXCEPTION 'pa_reopen_context_invalid' USING ERRCODE = '40001';
    END IF;

    SELECT * INTO v_expected
    FROM public.pa_operational_entry_versions
    WHERE id = p_expected_version_id
      AND entry_id = v_entry.id
      AND hospital_id = v_hospital_id
      AND status = 'void';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pa_expected_void_version_conflict' USING ERRCODE = '40001';
    END IF;

    INSERT INTO public.pa_operational_entry_versions (
        hospital_id, entry_id, previous_version_id, version_type, status,
        pa_visits, pa_originated_admissions, ward_originated_requests,
        ward_denials, icu_originated_requests, icu_as_ward_cases,
        reason, created_by
    )
    VALUES (
        v_hospital_id, v_entry.id, p_expected_version_id, 'reopen', 'active',
        p_pa_visits, p_pa_originated_admissions, p_ward_originated_requests,
        p_ward_denials, p_icu_originated_requests, p_icu_as_ward_cases,
        p_reason, v_actor_id
    )
    RETURNING * INTO v_version;

    UPDATE public.pa_operational_entries
    SET current_version_id = v_version.id
    WHERE id = v_entry.id AND hospital_id = v_hospital_id;

    RETURN to_jsonb(v_version) || jsonb_build_object('entry_id', v_entry.id);
END;
$$;

-- ============================================================================
-- ROW LEVEL SECURITY AND DIRECT DML PRIVILEGES
-- ============================================================================

ALTER TABLE public.pa_insurance_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pa_operational_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pa_operational_entry_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pa_campaign_sector_t0 ENABLE ROW LEVEL SECURITY;

CREATE POLICY pa_insurance_plans_select
    ON public.pa_insurance_plans
    FOR SELECT TO authenticated
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY pa_operational_entries_select
    ON public.pa_operational_entries
    FOR SELECT TO authenticated
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY pa_operational_entry_versions_select
    ON public.pa_operational_entry_versions
    FOR SELECT TO authenticated
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

CREATE POLICY pa_campaign_sector_t0_select
    ON public.pa_campaign_sector_t0
    FOR SELECT TO authenticated
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

REVOKE ALL
    ON public.pa_insurance_plans,
       public.pa_operational_entries,
       public.pa_operational_entry_versions,
       public.pa_campaign_sector_t0
    FROM PUBLIC, anon, authenticated;

REVOKE INSERT, UPDATE, DELETE
    ON public.pa_insurance_plans,
       public.pa_operational_entries,
       public.pa_operational_entry_versions,
       public.pa_campaign_sector_t0
    FROM anon, authenticated;

GRANT SELECT
    ON public.pa_insurance_plans,
       public.pa_operational_entries,
       public.pa_operational_entry_versions,
       public.pa_campaign_sector_t0
    TO authenticated;

GRANT ALL
    ON public.pa_insurance_plans,
       public.pa_operational_entries,
       public.pa_operational_entry_versions,
       public.pa_campaign_sector_t0
    TO service_role;

-- Trigger functions are database-internal and must not be callable as RPCs.
REVOKE ALL ON FUNCTION public.set_pa_insurance_plans_updated_at() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_pa_operational_entries_updated_at() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_pa_insurance_plan_tenant() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_pa_context_tenant_and_month() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_pa_version_counters() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_pa_version_tenant() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_pa_version_transition() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_pa_version_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_pa_t0_mutation() FROM PUBLIC;

-- Mutation RPCs are callable only by an authenticated session.  PUBLIC and
-- anon must never inherit execute access through PostgREST.
REVOKE EXECUTE ON FUNCTION public.create_pa_insurance_plan(TEXT)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_pa_insurance_plan(TEXT)
    TO authenticated;

REVOKE EXECUTE ON FUNCTION public.update_pa_insurance_plan_status(
    UUID, BOOLEAN, UUID, UUID, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_pa_insurance_plan_status(
    UUID, BOOLEAN, UUID, UUID, TEXT
) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.create_pa_operational_entry(
    UUID, UUID, DATE, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_pa_operational_entry(
    UUID, UUID, DATE, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER
) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.correct_pa_operational_entry(
    UUID, UUID, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.correct_pa_operational_entry(
    UUID, UUID, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT
) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.void_pa_operational_entry(UUID, UUID, TEXT)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_pa_operational_entry(UUID, UUID, TEXT)
    TO authenticated;

REVOKE EXECUTE ON FUNCTION public.reopen_pa_operational_entry(
    UUID, UUID, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_pa_operational_entry(
    UUID, UUID, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT
) TO authenticated;

COMMENT ON TABLE public.pa_insurance_plans IS
    'Hospital-scoped PA insurance plans; mutations are reserved for authorized RPCs.';
COMMENT ON TABLE public.pa_operational_entries IS
    'Unique hospital, sector, competence-month, and insurance-plan PA contexts.';
COMMENT ON TABLE public.pa_operational_entry_versions IS
    'Append-only version chain for aggregated PA operational entries.';
COMMENT ON TABLE public.pa_campaign_sector_t0 IS
    'Immutable first 70 percent adherence snapshot by hospital, campaign, and sector.';
