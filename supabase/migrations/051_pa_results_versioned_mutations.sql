-- Versioned PA entry mutations.
-- This migration replaces the initial mutation RPCs with audited, append-only
-- transactions. The previous versions and the current pointer are never
-- updated or deleted as part of a correction.

DROP FUNCTION IF EXISTS public.create_pa_operational_entry(
    UUID, UUID, DATE, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER
);
DROP FUNCTION IF EXISTS public.correct_pa_operational_entry(
    UUID, UUID, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT
);
DROP FUNCTION IF EXISTS public.void_pa_operational_entry(UUID, UUID, TEXT);
DROP FUNCTION IF EXISTS public.reopen_pa_operational_entry(
    UUID, UUID, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT
);

CREATE OR REPLACE FUNCTION public.pa_operational_entry_response(
    p_entry public.pa_operational_entries,
    p_version public.pa_operational_entry_versions
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_created_by_name TEXT;
BEGIN
    SELECT LEFT(
        regexp_replace(
            btrim(COALESCE(p.full_name, 'Gestor')),
            '[[:cntrl:]]',
            '',
            'g'
        ),
        120
    )
    INTO v_created_by_name
    FROM public.profiles p
    WHERE p.id = p_version.created_by
      AND p.hospital_id = p_version.hospital_id;

    RETURN jsonb_build_object(
        'entry_id', p_entry.id,
        'version_id', p_version.id,
        'version_type', p_version.version_type,
        'status', p_version.status,
        'sector_id', p_entry.sector_id,
        'insurance_plan_id', p_entry.insurance_plan_id,
        'competence_month', p_entry.competence_month,
        'previous_version_id', p_version.previous_version_id,
        'pa_visits', p_version.pa_visits,
        'pa_originated_admissions', p_version.pa_originated_admissions,
        'ward_originated_requests', p_version.ward_originated_requests,
        'ward_denials', p_version.ward_denials,
        'icu_originated_requests', p_version.icu_originated_requests,
        'icu_as_ward_cases', p_version.icu_as_ward_cases,
        'reason', p_version.reason,
        'created_by', p_version.created_by,
        'created_by_name', LEFT(COALESCE(NULLIF(v_created_by_name, ''), 'Gestor'), 120),
        'created_at', p_version.created_at
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.append_pa_operational_audit(
    p_event_type TEXT,
    p_actor_id UUID,
    p_hospital_id UUID,
    p_entry_id UUID,
    p_old_value JSONB,
    p_new_value JSONB,
    p_ip_address TEXT,
    p_user_agent TEXT,
    p_audit_created_at TEXT,
    p_audit_signature TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
    -- The domain values are built by the RPC, never accepted from the caller.
    -- The append helper participates in the same transaction as the mutation.
    PERFORM public.append_mandatory_campaign_audit(
        p_event_type,
        p_actor_id,
        p_hospital_id,
        'pa_operational_entry',
        p_entry_id,
        p_old_value,
        p_new_value,
        p_ip_address,
        p_user_agent,
        p_audit_created_at,
        p_audit_signature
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
    p_icu_as_ward_cases INTEGER,
    p_entry_id UUID,
    p_version_id UUID,
    p_audit_created_at TEXT,
    p_audit_signature TEXT,
    p_ip_address TEXT DEFAULT NULL,
    p_user_agent TEXT DEFAULT NULL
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
    PERFORM set_config('statement_timeout', '30s', true);
    IF v_actor_id IS NULL OR v_hospital_id IS NULL OR NOT public.is_manager() THEN
        RAISE EXCEPTION 'pa_manager_required' USING ERRCODE = '42501';
    END IF;
    IF p_pa_visits IS NULL
       OR p_pa_originated_admissions IS NULL
       OR p_ward_originated_requests IS NULL
       OR p_ward_denials IS NULL
       OR p_icu_originated_requests IS NULL
       OR p_icu_as_ward_cases IS NULL THEN
        RAISE EXCEPTION 'pa_counters_required' USING ERRCODE = '22023';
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
        id, hospital_id, sector_id, competence_month, insurance_plan_id
    )
    VALUES (
        p_entry_id, v_hospital_id, p_sector_id, p_competence_month, p_insurance_plan_id
    )
    RETURNING * INTO v_entry;

    INSERT INTO public.pa_operational_entry_versions (
        id, hospital_id, entry_id, previous_version_id, version_type, status,
        pa_visits, pa_originated_admissions, ward_originated_requests,
        ward_denials, icu_originated_requests, icu_as_ward_cases,
        reason, created_by
    )
    VALUES (
        p_version_id, v_hospital_id, v_entry.id, NULL, 'initial', 'active',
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

    PERFORM public.append_pa_operational_audit(
        'pa_operational_result_created',
        v_actor_id,
        v_hospital_id,
        v_entry.id,
        NULL,
        jsonb_build_object(
            'schema_version', 1,
            'version_id', v_version.id,
            'version_type', v_version.version_type,
            'status', v_version.status,
            'sector_id', v_entry.sector_id,
            'insurance_plan_id', v_entry.insurance_plan_id,
            'competence_month', v_entry.competence_month,
            'pa_visits', v_version.pa_visits,
            'pa_originated_admissions', v_version.pa_originated_admissions,
            'ward_originated_requests', v_version.ward_originated_requests,
            'ward_denials', v_version.ward_denials,
            'icu_originated_requests', v_version.icu_originated_requests,
            'icu_as_ward_cases', v_version.icu_as_ward_cases
        ),
        p_ip_address,
        p_user_agent,
        p_audit_created_at,
        p_audit_signature
    );

    RETURN public.pa_operational_entry_response(v_entry, v_version);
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
    p_reason TEXT,
    p_version_id UUID,
    p_audit_created_at TEXT,
    p_audit_signature TEXT,
    p_ip_address TEXT DEFAULT NULL,
    p_user_agent TEXT DEFAULT NULL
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
    PERFORM set_config('statement_timeout', '30s', true);
    IF v_actor_id IS NULL OR v_hospital_id IS NULL OR NOT public.is_manager() THEN
        RAISE EXCEPTION 'pa_manager_required' USING ERRCODE = '42501';
    END IF;
    IF p_reason IS NULL OR char_length(btrim(p_reason)) = 0
       OR char_length(btrim(p_reason)) > 500 THEN
        RAISE EXCEPTION 'pa_reason_invalid' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_entry
    FROM public.pa_operational_entries
    WHERE id = p_entry_id
      AND hospital_id = v_hospital_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pa_entry_not_found' USING ERRCODE = 'P0002';
    END IF;
    IF v_entry.current_version_id IS NULL THEN
        RAISE EXCEPTION 'pa_entry_not_active' USING ERRCODE = 'P0001';
    END IF;
    IF v_entry.current_version_id IS DISTINCT FROM p_expected_version_id THEN
        RAISE EXCEPTION 'pa_expected_version_conflict' USING ERRCODE = '40001';
    END IF;

    SELECT * INTO v_current
    FROM public.pa_operational_entry_versions
    WHERE id = v_entry.current_version_id
      AND entry_id = v_entry.id
      AND hospital_id = v_hospital_id
      AND status = 'active';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pa_entry_not_active' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.pa_operational_entry_versions (
        id, hospital_id, entry_id, previous_version_id, version_type, status,
        pa_visits, pa_originated_admissions, ward_originated_requests,
        ward_denials, icu_originated_requests, icu_as_ward_cases,
        reason, created_by
    )
    VALUES (
        p_version_id, v_hospital_id, v_entry.id, v_current.id, 'correction', 'active',
        p_pa_visits, p_pa_originated_admissions, p_ward_originated_requests,
        p_ward_denials, p_icu_originated_requests, p_icu_as_ward_cases,
        btrim(p_reason), v_actor_id
    )
    RETURNING * INTO v_version;

    UPDATE public.pa_operational_entries
    SET current_version_id = v_version.id
    WHERE id = v_entry.id
      AND hospital_id = v_hospital_id
    RETURNING * INTO v_entry;

    PERFORM public.append_pa_operational_audit(
        'pa_operational_result_corrected',
        v_actor_id,
        v_hospital_id,
        v_entry.id,
        jsonb_build_object(
            'schema_version', 1,
            'version_id', v_current.id,
            'version_type', v_current.version_type,
            'status', v_current.status,
            'pa_visits', v_current.pa_visits,
            'pa_originated_admissions', v_current.pa_originated_admissions,
            'ward_originated_requests', v_current.ward_originated_requests,
            'ward_denials', v_current.ward_denials,
            'icu_originated_requests', v_current.icu_originated_requests,
            'icu_as_ward_cases', v_current.icu_as_ward_cases
        ),
        jsonb_build_object(
            'schema_version', 1,
            'version_id', v_version.id,
            'version_type', v_version.version_type,
            'status', v_version.status,
            'reason', v_version.reason,
            'pa_visits', v_version.pa_visits,
            'pa_originated_admissions', v_version.pa_originated_admissions,
            'ward_originated_requests', v_version.ward_originated_requests,
            'ward_denials', v_version.ward_denials,
            'icu_originated_requests', v_version.icu_originated_requests,
            'icu_as_ward_cases', v_version.icu_as_ward_cases
        ),
        p_ip_address,
        p_user_agent,
        p_audit_created_at,
        p_audit_signature
    );

    RETURN public.pa_operational_entry_response(v_entry, v_version);
END;
$$;

CREATE OR REPLACE FUNCTION public.void_pa_operational_entry(
    p_entry_id UUID,
    p_expected_version_id UUID,
    p_reason TEXT,
    p_version_id UUID,
    p_audit_created_at TEXT,
    p_audit_signature TEXT,
    p_ip_address TEXT DEFAULT NULL,
    p_user_agent TEXT DEFAULT NULL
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
    PERFORM set_config('statement_timeout', '30s', true);
    IF v_actor_id IS NULL OR v_hospital_id IS NULL OR NOT public.is_manager() THEN
        RAISE EXCEPTION 'pa_manager_required' USING ERRCODE = '42501';
    END IF;
    IF p_reason IS NULL OR char_length(btrim(p_reason)) = 0
       OR char_length(btrim(p_reason)) > 500 THEN
        RAISE EXCEPTION 'pa_reason_invalid' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_entry
    FROM public.pa_operational_entries
    WHERE id = p_entry_id
      AND hospital_id = v_hospital_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pa_entry_not_found' USING ERRCODE = 'P0002';
    END IF;
    IF v_entry.current_version_id IS NULL THEN
        RAISE EXCEPTION 'pa_entry_not_active' USING ERRCODE = 'P0001';
    END IF;
    IF v_entry.current_version_id IS DISTINCT FROM p_expected_version_id THEN
        RAISE EXCEPTION 'pa_expected_version_conflict' USING ERRCODE = '40001';
    END IF;

    SELECT * INTO v_current
    FROM public.pa_operational_entry_versions
    WHERE id = v_entry.current_version_id
      AND entry_id = v_entry.id
      AND hospital_id = v_hospital_id
      AND status = 'active';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pa_entry_not_active' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.pa_operational_entry_versions (
        id, hospital_id, entry_id, previous_version_id, version_type, status,
        pa_visits, pa_originated_admissions, ward_originated_requests,
        ward_denials, icu_originated_requests, icu_as_ward_cases,
        reason, created_by
    )
    VALUES (
        p_version_id, v_hospital_id, v_entry.id, v_current.id, 'void', 'void',
        v_current.pa_visits, v_current.pa_originated_admissions,
        v_current.ward_originated_requests, v_current.ward_denials,
        v_current.icu_originated_requests, v_current.icu_as_ward_cases,
        btrim(p_reason), v_actor_id
    )
    RETURNING * INTO v_version;

    UPDATE public.pa_operational_entries
    SET current_version_id = NULL
    WHERE id = v_entry.id
      AND hospital_id = v_hospital_id
    RETURNING * INTO v_entry;

    PERFORM public.append_pa_operational_audit(
        'pa_operational_result_voided',
        v_actor_id,
        v_hospital_id,
        v_entry.id,
        jsonb_build_object(
            'schema_version', 1,
            'version_id', v_current.id,
            'version_type', v_current.version_type,
            'status', v_current.status,
            'pa_visits', v_current.pa_visits,
            'pa_originated_admissions', v_current.pa_originated_admissions,
            'ward_originated_requests', v_current.ward_originated_requests,
            'ward_denials', v_current.ward_denials,
            'icu_originated_requests', v_current.icu_originated_requests,
            'icu_as_ward_cases', v_current.icu_as_ward_cases
        ),
        jsonb_build_object(
            'schema_version', 1,
            'version_id', v_version.id,
            'version_type', v_version.version_type,
            'status', v_version.status,
            'reason', v_version.reason,
            'pa_visits', v_version.pa_visits,
            'pa_originated_admissions', v_version.pa_originated_admissions,
            'ward_originated_requests', v_version.ward_originated_requests,
            'ward_denials', v_version.ward_denials,
            'icu_originated_requests', v_version.icu_originated_requests,
            'icu_as_ward_cases', v_version.icu_as_ward_cases
        ),
        p_ip_address,
        p_user_agent,
        p_audit_created_at,
        p_audit_signature
    );

    RETURN public.pa_operational_entry_response(v_entry, v_version);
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
    p_reason TEXT,
    p_version_id UUID,
    p_audit_created_at TEXT,
    p_audit_signature TEXT,
    p_ip_address TEXT DEFAULT NULL,
    p_user_agent TEXT DEFAULT NULL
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
    PERFORM set_config('statement_timeout', '30s', true);
    IF v_actor_id IS NULL OR v_hospital_id IS NULL OR NOT public.is_manager() THEN
        RAISE EXCEPTION 'pa_manager_required' USING ERRCODE = '42501';
    END IF;
    IF p_reason IS NULL OR char_length(btrim(p_reason)) = 0
       OR char_length(btrim(p_reason)) > 500 THEN
        RAISE EXCEPTION 'pa_reason_invalid' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_entry
    FROM public.pa_operational_entries
    WHERE id = p_entry_id
      AND hospital_id = v_hospital_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pa_entry_not_found' USING ERRCODE = 'P0002';
    END IF;
    IF v_entry.current_version_id IS NOT NULL THEN
        RAISE EXCEPTION 'pa_reopen_context_invalid' USING ERRCODE = '40001';
    END IF;

    SELECT * INTO v_expected
    FROM public.pa_operational_entry_versions
    WHERE id = p_expected_version_id
      AND entry_id = v_entry.id
      AND hospital_id = v_hospital_id
      AND status = 'void'
      AND NOT EXISTS (
          SELECT 1
          FROM public.pa_operational_entry_versions child
          WHERE child.previous_version_id = p_expected_version_id
            AND child.entry_id = v_entry.id
            AND child.hospital_id = v_hospital_id
      );
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pa_expected_void_version_conflict' USING ERRCODE = '40001';
    END IF;

    INSERT INTO public.pa_operational_entry_versions (
        id, hospital_id, entry_id, previous_version_id, version_type, status,
        pa_visits, pa_originated_admissions, ward_originated_requests,
        ward_denials, icu_originated_requests, icu_as_ward_cases,
        reason, created_by
    )
    VALUES (
        p_version_id, v_hospital_id, v_entry.id, v_expected.id, 'reopen', 'active',
        p_pa_visits, p_pa_originated_admissions, p_ward_originated_requests,
        p_ward_denials, p_icu_originated_requests, p_icu_as_ward_cases,
        btrim(p_reason), v_actor_id
    )
    RETURNING * INTO v_version;

    UPDATE public.pa_operational_entries
    SET current_version_id = v_version.id
    WHERE id = v_entry.id
      AND hospital_id = v_hospital_id
    RETURNING * INTO v_entry;

    PERFORM public.append_pa_operational_audit(
        'pa_operational_result_reopened',
        v_actor_id,
        v_hospital_id,
        v_entry.id,
        jsonb_build_object(
            'schema_version', 1,
            'version_id', v_expected.id,
            'version_type', v_expected.version_type,
            'status', v_expected.status,
            'pa_visits', v_expected.pa_visits,
            'pa_originated_admissions', v_expected.pa_originated_admissions,
            'ward_originated_requests', v_expected.ward_originated_requests,
            'ward_denials', v_expected.ward_denials,
            'icu_originated_requests', v_expected.icu_originated_requests,
            'icu_as_ward_cases', v_expected.icu_as_ward_cases
        ),
        jsonb_build_object(
            'schema_version', 1,
            'version_id', v_version.id,
            'version_type', v_version.version_type,
            'status', v_version.status,
            'reason', v_version.reason,
            'pa_visits', v_version.pa_visits,
            'pa_originated_admissions', v_version.pa_originated_admissions,
            'ward_originated_requests', v_version.ward_originated_requests,
            'ward_denials', v_version.ward_denials,
            'icu_originated_requests', v_version.icu_originated_requests,
            'icu_as_ward_cases', v_version.icu_as_ward_cases
        ),
        p_ip_address,
        p_user_agent,
        p_audit_created_at,
        p_audit_signature
    );

    RETURN public.pa_operational_entry_response(v_entry, v_version);
END;
$$;

REVOKE ALL ON FUNCTION public.pa_operational_entry_response(
    public.pa_operational_entries, public.pa_operational_entry_versions
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.append_pa_operational_audit(
    TEXT, UUID, UUID, UUID, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.create_pa_operational_entry(
    UUID, UUID, DATE, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER,
    UUID, UUID, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_pa_operational_entry(
    UUID, UUID, DATE, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER,
    UUID, UUID, TEXT, TEXT, TEXT, TEXT
) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.correct_pa_operational_entry(
    UUID, UUID, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT,
    UUID, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.correct_pa_operational_entry(
    UUID, UUID, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT,
    UUID, TEXT, TEXT, TEXT, TEXT
) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.void_pa_operational_entry(
    UUID, UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT
)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_pa_operational_entry(
    UUID, UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT
)
    TO authenticated;

REVOKE EXECUTE ON FUNCTION public.reopen_pa_operational_entry(
    UUID, UUID, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT,
    UUID, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_pa_operational_entry(
    UUID, UUID, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER, TEXT,
    UUID, TEXT, TEXT, TEXT, TEXT
) TO authenticated;
