-- A campaign without content cannot produce a completion-based T0 yet, but
-- its activation must remain independent from the PA analytics lifecycle.
CREATE OR REPLACE FUNCTION public.evaluate_mandatory_campaign_sector_t0(
    p_hospital_id UUID,
    p_campaign_id UUID,
    p_sector_id UUID,
    p_actor_id UUID,
    p_ip_address TEXT DEFAULT NULL,
    p_user_agent TEXT DEFAULT NULL,
    p_audit_created_at TEXT DEFAULT NULL,
    p_audit_signature TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_campaign RECORD;
    v_snapshot public.pa_campaign_sector_t0;
    v_candidate RECORD;
    v_latest RECORD;
    v_lesson_count INTEGER;
    v_fixed_at TIMESTAMPTZ;
    v_lock_key BIGINT;
    v_actor_valid BOOLEAN;
BEGIN
    PERFORM set_config('statement_timeout', '30s', true);
    IF p_hospital_id IS NULL OR p_campaign_id IS NULL OR p_sector_id IS NULL
       OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'pa_t0_context_required' USING ERRCODE = 'P0001';
    END IF;
    IF (SELECT auth.uid()) IS NOT NULL
       AND (SELECT auth.uid()) IS DISTINCT FROM p_actor_id THEN
        RAISE EXCEPTION 'pa_t0_actor_mismatch' USING ERRCODE = '42501';
    END IF;

    v_lock_key := hashtextextended(
        p_hospital_id::TEXT || ':' || p_campaign_id::TEXT || ':' || p_sector_id::TEXT,
        0
    );
    PERFORM pg_advisory_xact_lock(v_lock_key);

    SELECT c.id, c.hospital_id, c.track_id, c.status, c.activated_at
    INTO v_campaign
    FROM public.mandatory_track_campaigns c
    WHERE c.id = p_campaign_id
      AND c.hospital_id = p_hospital_id
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'pa_t0_campaign_not_found' USING ERRCODE = 'P0004';
    END IF;
    IF v_campaign.status <> 'active' OR v_campaign.activated_at IS NULL THEN
        RAISE EXCEPTION 'pa_t0_campaign_not_active' USING ERRCODE = 'P0002';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.hospital_sectors s
        WHERE s.id = p_sector_id
          AND s.hospital_id = p_hospital_id
    ) THEN
        RAISE EXCEPTION 'pa_t0_sector_not_found' USING ERRCODE = 'P0004';
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = p_actor_id
          AND p.hospital_id = p_hospital_id
          AND p.role IN ('manager', 'doctor')
          AND p.deleted_at IS NULL
    )
    INTO v_actor_valid;
    IF NOT v_actor_valid THEN
        RAISE EXCEPTION 'pa_t0_actor_invalid' USING ERRCODE = 'P0004';
    END IF;

    SELECT COUNT(*)::INTEGER
    INTO v_lesson_count
    FROM public.lessons l
    WHERE l.track_id = v_campaign.track_id
      AND l.deleted_at IS NULL;
    IF v_lesson_count = 0 THEN
        RETURN jsonb_build_object(
            'status', 'pending',
            'replayed', false,
            'reason', 'track_without_lessons',
            'eligible_count', 0,
            'completed_count', 0,
            'adherence_percentage', NULL
        );
    END IF;

    SELECT *
    INTO v_snapshot
    FROM public.pa_campaign_sector_t0 t0
    WHERE t0.hospital_id = p_hospital_id
      AND t0.campaign_id = p_campaign_id
      AND t0.sector_id = p_sector_id;
    IF FOUND THEN
        RETURN jsonb_build_object(
            'status', 'fixed',
            'replayed', true,
            'snapshot', to_jsonb(v_snapshot)
        );
    END IF;

    SELECT m.event_id, m.effective_at, m.eligible_count, m.completed_count,
           m.adherence_percentage
    INTO v_candidate
    FROM public.get_mandatory_campaign_sector_t0_metrics(
        p_hospital_id, p_campaign_id, p_sector_id
    ) m
    WHERE m.eligible_count > 0
      AND m.completed_count * 100 >= m.eligible_count * 70
    ORDER BY m.effective_at ASC, m.event_id ASC
    LIMIT 1;

    IF NOT FOUND THEN
        SELECT m.event_id, m.effective_at, m.eligible_count, m.completed_count,
               m.adherence_percentage
        INTO v_latest
        FROM public.get_mandatory_campaign_sector_t0_metrics(
            p_hospital_id, p_campaign_id, p_sector_id
        ) m
        ORDER BY m.effective_at DESC, m.event_id DESC
        LIMIT 1;

        RETURN jsonb_build_object(
            'status', 'pending',
            'replayed', false,
            'eligible_count', COALESCE(v_latest.eligible_count, 0),
            'completed_count', COALESCE(v_latest.completed_count, 0),
            'adherence_percentage', v_latest.adherence_percentage
        );
    END IF;

    v_fixed_at := clock_timestamp();
    INSERT INTO public.pa_campaign_sector_t0 (
        hospital_id,
        campaign_id,
        sector_id,
        effective_at,
        fixed_at,
        eligible_count,
        completed_count,
        adherence_percentage
    )
    VALUES (
        p_hospital_id,
        p_campaign_id,
        p_sector_id,
        v_candidate.effective_at,
        v_fixed_at,
        v_candidate.eligible_count,
        v_candidate.completed_count,
        v_candidate.adherence_percentage
    )
    ON CONFLICT (hospital_id, campaign_id, sector_id) DO NOTHING
    RETURNING * INTO v_snapshot;

    IF NOT FOUND THEN
        SELECT *
        INTO v_snapshot
        FROM public.pa_campaign_sector_t0 t0
        WHERE t0.hospital_id = p_hospital_id
          AND t0.campaign_id = p_campaign_id
          AND t0.sector_id = p_sector_id;
        RETURN jsonb_build_object(
            'status', 'fixed',
            'replayed', true,
            'snapshot', to_jsonb(v_snapshot)
        );
    END IF;

    PERFORM public.append_mandatory_campaign_audit(
        'pa_campaign_sector_t0_fixed',
        p_actor_id,
        p_hospital_id,
        'pa_campaign_sector_t0',
        v_candidate.event_id,
        NULL,
        jsonb_build_object(
            'hospital_id', p_hospital_id,
            'campaign_id', p_campaign_id,
            'sector_id', p_sector_id,
            'source_event_id', v_candidate.event_id,
            'effective_at', v_candidate.effective_at,
            'fixed_at', v_fixed_at,
            'eligible_count', v_candidate.eligible_count,
            'completed_count', v_candidate.completed_count,
            'adherence_percentage', v_candidate.adherence_percentage
        ),
        p_ip_address,
        p_user_agent,
        COALESCE(p_audit_created_at, v_fixed_at::TEXT),
        COALESCE(p_audit_signature, 'pa-t0-evaluator')
    );

    RETURN jsonb_build_object(
        'status', 'fixed',
        'replayed', false,
        'source_event_id', v_candidate.event_id,
        'snapshot', to_jsonb(v_snapshot)
    );
END;
$$;
