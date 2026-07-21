-- Apply active scope overrides immediately and keep assignment due dates temporal.
-- This migration supersedes the configuration RPCs from 042 while preserving
-- their signatures and idempotency contract.

CREATE OR REPLACE FUNCTION public.replace_mandatory_campaign_scope_configuration(
    p_campaign_id UUID,
    p_hospital_id UUID,
    p_actor_id UUID,
    p_team_ids UUID[],
    p_sector_ids UUID[],
    p_doctor_overrides JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM unnest(COALESCE(p_team_ids, ARRAY[]::UUID[])) AS ids(id)
        GROUP BY ids.id
        HAVING COUNT(*) > 1
    ) OR EXISTS (
        SELECT 1
        FROM unnest(COALESCE(p_sector_ids, ARRAY[]::UUID[])) AS ids(id)
        GROUP BY ids.id
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'campaign_scope_invalid' USING ERRCODE = 'P0001';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM unnest(COALESCE(p_team_ids, ARRAY[]::UUID[])) AS ids(id)
        LEFT JOIN public.hospital_teams t
          ON t.id = ids.id
         AND t.hospital_id = p_hospital_id
         AND t.is_active
         AND t.deleted_at IS NULL
        WHERE t.id IS NULL
    ) OR EXISTS (
        SELECT 1
        FROM unnest(COALESCE(p_sector_ids, ARRAY[]::UUID[])) AS ids(id)
        LEFT JOIN public.hospital_sectors s
          ON s.id = ids.id
         AND s.hospital_id = p_hospital_id
         AND s.is_active
         AND s.deleted_at IS NULL
        WHERE s.id IS NULL
    ) THEN
        RAISE EXCEPTION 'campaign_scope_invalid' USING ERRCODE = 'P0001';
    END IF;

    IF jsonb_typeof(COALESCE(p_doctor_overrides, '[]'::JSONB)) <> 'array'
       OR EXISTS (
           SELECT 1
           FROM jsonb_to_recordset(COALESCE(p_doctor_overrides, '[]'::JSONB))
               AS overrides(doctor_id UUID, action TEXT)
           WHERE overrides.doctor_id IS NULL
              OR overrides.action NOT IN ('include', 'exclude')
       )
       OR EXISTS (
           SELECT 1
           FROM jsonb_to_recordset(COALESCE(p_doctor_overrides, '[]'::JSONB))
               AS overrides(doctor_id UUID, action TEXT)
           GROUP BY overrides.doctor_id
           HAVING COUNT(*) > 1
       )
       OR EXISTS (
           SELECT 1
           FROM jsonb_to_recordset(COALESCE(p_doctor_overrides, '[]'::JSONB))
               AS overrides(doctor_id UUID, action TEXT)
           LEFT JOIN public.profiles p
             ON p.id = overrides.doctor_id
            AND p.hospital_id = p_hospital_id
            AND p.role = 'doctor'
            AND p.deleted_at IS NULL
           WHERE p.id IS NULL
       ) THEN
        RAISE EXCEPTION 'campaign_scope_invalid' USING ERRCODE = 'P0001';
    END IF;

    DELETE FROM public.mandatory_campaign_team_scopes
    WHERE campaign_id = p_campaign_id;
    DELETE FROM public.mandatory_campaign_sector_scopes
    WHERE campaign_id = p_campaign_id;
    DELETE FROM public.mandatory_campaign_doctor_overrides
    WHERE campaign_id = p_campaign_id;

    INSERT INTO public.mandatory_campaign_team_scopes (
        campaign_id, hospital_id, team_id, created_by
    )
    SELECT p_campaign_id, p_hospital_id, ids.id, p_actor_id
    FROM unnest(COALESCE(p_team_ids, ARRAY[]::UUID[])) AS ids(id);

    INSERT INTO public.mandatory_campaign_sector_scopes (
        campaign_id, hospital_id, sector_id, created_by
    )
    SELECT p_campaign_id, p_hospital_id, ids.id, p_actor_id
    FROM unnest(COALESCE(p_sector_ids, ARRAY[]::UUID[])) AS ids(id);

    INSERT INTO public.mandatory_campaign_doctor_overrides (
        campaign_id, hospital_id, doctor_id, action, created_by
    )
    SELECT p_campaign_id, p_hospital_id, overrides.doctor_id, overrides.action, p_actor_id
    FROM jsonb_to_recordset(COALESCE(p_doctor_overrides, '[]'::JSONB))
        AS overrides(doctor_id UUID, action TEXT);

    PERFORM public.refresh_mandatory_campaign_effective_scope(
        p_campaign_id,
        p_hospital_id
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.reconcile_mandatory_campaign_scope_change(
    p_campaign_id UUID,
    p_hospital_id UUID,
    p_actor_id UUID,
    p_event_at TIMESTAMPTZ,
    p_ip_address TEXT DEFAULT NULL,
    p_user_agent TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_campaign RECORD;
    v_doctor RECORD;
    v_assignment public.mandatory_campaign_assignments;
    v_entered_scope_at TIMESTAMPTZ;
    v_individual_due_date DATE;
    v_is_eligible BOOLEAN;
    v_has_assignment BOOLEAN;
    v_created_count INTEGER := 0;
    v_closed_count INTEGER := 0;
BEGIN
    SELECT *
    INTO v_campaign
    FROM public.mandatory_track_campaigns c
    WHERE c.id = p_campaign_id
      AND c.hospital_id = p_hospital_id
      AND c.status = 'active'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'campaign_not_found' USING ERRCODE = 'P0004';
    END IF;

    FOR v_doctor IN
        SELECT p.id AS doctor_id
        FROM public.profiles p
        WHERE p.hospital_id = p_hospital_id
          AND p.role = 'doctor'
          AND p.deleted_at IS NULL
        ORDER BY p.id
    LOOP
        SELECT *
        INTO v_assignment
        FROM public.mandatory_campaign_assignments a
        WHERE a.campaign_id = p_campaign_id
          AND a.hospital_id = p_hospital_id
          AND a.doctor_id = v_doctor.doctor_id
          AND a.exited_scope_at IS NULL
        ORDER BY a.entered_scope_at DESC, a.id DESC
        LIMIT 1
        FOR UPDATE;
        v_has_assignment := FOUND;
        v_is_eligible := public.mandatory_campaign_doctor_is_eligible(
            p_campaign_id,
            p_hospital_id,
            v_doctor.doctor_id
        );

        IF v_is_eligible AND NOT v_has_assignment THEN
            v_entered_scope_at := GREATEST(p_event_at, v_campaign.activated_at);
            v_individual_due_date := NULL;
            IF v_entered_scope_at::DATE > v_campaign.original_due_date THEN
                v_individual_due_date := v_entered_scope_at::DATE
                    + (v_campaign.original_due_date - v_campaign.activated_at::DATE);
            END IF;

            INSERT INTO public.mandatory_campaign_assignments (
                hospital_id, campaign_id, doctor_id, entered_scope_at,
                individual_due_date, applicable_due_date
            )
            VALUES (
                p_hospital_id,
                p_campaign_id,
                v_doctor.doctor_id,
                v_entered_scope_at,
                v_individual_due_date,
                COALESCE(v_individual_due_date, v_campaign.current_due_date)
            )
            RETURNING * INTO v_assignment;
            v_created_count := v_created_count + 1;

            PERFORM public.append_mandatory_campaign_audit(
                'mandatory_campaign_assignment_created',
                p_actor_id,
                p_hospital_id,
                'mandatory_campaign_assignment',
                v_assignment.id,
                NULL,
                jsonb_build_object(
                    'campaign_id', p_campaign_id,
                    'doctor_id', v_doctor.doctor_id,
                    'entered_scope_at', v_assignment.entered_scope_at,
                    'applicable_due_date', v_assignment.applicable_due_date
                ),
                p_ip_address,
                p_user_agent,
                clock_timestamp()::TEXT,
                'campaign-scope-reconciliation'
            );
        ELSIF NOT v_is_eligible
              AND v_has_assignment
              AND v_assignment.entered_scope_at <= p_event_at THEN
            UPDATE public.mandatory_campaign_assignments
            SET exited_scope_at = p_event_at
            WHERE id = v_assignment.id
            RETURNING * INTO v_assignment;
            v_closed_count := v_closed_count + 1;

            PERFORM public.append_mandatory_campaign_audit(
                'mandatory_campaign_assignment_ended',
                p_actor_id,
                p_hospital_id,
                'mandatory_campaign_assignment',
                v_assignment.id,
                jsonb_build_object('exited_scope_at', NULL),
                jsonb_build_object(
                    'campaign_id', p_campaign_id,
                    'doctor_id', v_doctor.doctor_id,
                    'exited_scope_at', v_assignment.exited_scope_at
                ),
                p_ip_address,
                p_user_agent,
                clock_timestamp()::TEXT,
                'campaign-scope-reconciliation'
            );
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'processed', true,
        'created_count', v_created_count,
        'closed_count', v_closed_count
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.replace_mandatory_campaign_scope(
    p_campaign_id UUID,
    p_hospital_id UUID,
    p_actor_id UUID,
    p_team_ids UUID[],
    p_sector_ids UUID[],
    p_doctor_overrides JSONB,
    p_idempotency_key TEXT,
    p_endpoint TEXT,
    p_audit_event_type TEXT,
    p_audit_resource_type TEXT,
    p_audit_resource_id UUID,
    p_audit_old_value JSONB,
    p_audit_new_value JSONB,
    p_audit_ip_address TEXT,
    p_audit_user_agent TEXT,
    p_audit_created_at TEXT,
    p_audit_signature TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_claim JSONB;
    v_campaign public.mandatory_track_campaigns;
    v_event_at TIMESTAMPTZ;
    v_reconciliation JSONB;
    v_response JSONB;
BEGIN
    PERFORM public.assert_mandatory_campaign_manager(p_actor_id, p_hospital_id);
    v_claim := public.claim_mandatory_campaign_mutation(p_idempotency_key, p_endpoint);
    IF (v_claim->>'claimed')::BOOLEAN = false THEN
        RETURN jsonb_build_object('replayed', true, 'response', v_claim->'response');
    END IF;

    SELECT *
    INTO v_campaign
    FROM public.mandatory_track_campaigns c
    WHERE c.id = p_campaign_id
      AND c.hospital_id = p_hospital_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'campaign_not_found' USING ERRCODE = 'P0004';
    END IF;
    IF v_campaign.status NOT IN ('draft', 'active') THEN
        RAISE EXCEPTION 'campaign_scope_requires_draft' USING ERRCODE = 'P0002';
    END IF;

    IF v_campaign.status = 'active' THEN
        v_event_at := clock_timestamp();
    END IF;

    PERFORM public.replace_mandatory_campaign_scope_configuration(
        p_campaign_id,
        p_hospital_id,
        p_actor_id,
        p_team_ids,
        p_sector_ids,
        p_doctor_overrides
    );

    IF v_campaign.status = 'active' THEN
        v_reconciliation := public.reconcile_mandatory_campaign_scope_change(
            p_campaign_id,
            p_hospital_id,
            p_actor_id,
            v_event_at,
            p_audit_ip_address,
            p_audit_user_agent
        );
    ELSE
        v_reconciliation := jsonb_build_object(
            'processed', false,
            'created_count', 0,
            'closed_count', 0
        );
    END IF;

    UPDATE public.mandatory_track_campaigns
    SET updated_at = COALESCE(v_event_at, clock_timestamp())
    WHERE id = p_campaign_id;

    PERFORM public.append_mandatory_campaign_audit(
        p_audit_event_type,
        p_actor_id,
        p_hospital_id,
        p_audit_resource_type,
        p_audit_resource_id,
        p_audit_old_value,
        p_audit_new_value || jsonb_build_object('reconciliation', v_reconciliation),
        p_audit_ip_address,
        p_audit_user_agent,
        p_audit_created_at,
        p_audit_signature
    );

    v_response := jsonb_build_object(
        'campaign_id', p_campaign_id,
        'status', v_campaign.status,
        'updated_at', COALESCE(v_event_at, clock_timestamp()),
        'reconciliation', v_reconciliation
    );
    UPDATE public.idempotency_logs
    SET response = v_response
    WHERE idempotency_key = p_idempotency_key
      AND endpoint = p_endpoint;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'campaign_idempotency_response_store_failed' USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('replayed', false, 'response', v_response);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_mandatory_campaign_due_date(
    p_campaign_id UUID,
    p_hospital_id UUID,
    p_actor_id UUID,
    p_due_date DATE,
    p_idempotency_key TEXT,
    p_endpoint TEXT,
    p_audit_event_type TEXT,
    p_audit_resource_type TEXT,
    p_audit_resource_id UUID,
    p_audit_old_value JSONB,
    p_audit_new_value JSONB,
    p_audit_ip_address TEXT,
    p_audit_user_agent TEXT,
    p_audit_created_at TEXT,
    p_audit_signature TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_claim JSONB;
    v_campaign public.mandatory_track_campaigns;
    v_response JSONB;
BEGIN
    PERFORM public.assert_mandatory_campaign_manager(p_actor_id, p_hospital_id);
    v_claim := public.claim_mandatory_campaign_mutation(p_idempotency_key, p_endpoint);
    IF (v_claim->>'claimed')::BOOLEAN = false THEN
        RETURN jsonb_build_object('replayed', true, 'response', v_claim->'response');
    END IF;

    SELECT *
    INTO v_campaign
    FROM public.mandatory_track_campaigns c
    WHERE c.id = p_campaign_id
      AND c.hospital_id = p_hospital_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'campaign_not_found' USING ERRCODE = 'P0004';
    END IF;
    IF v_campaign.status = 'archived' THEN
        RAISE EXCEPTION 'campaign_due_date_not_editable' USING ERRCODE = 'P0002';
    END IF;
    IF p_due_date < CURRENT_DATE THEN
        RAISE EXCEPTION 'campaign_due_date_in_past' USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.mandatory_track_campaigns
    SET original_due_date = COALESCE(original_due_date, p_due_date),
        current_due_date = p_due_date,
        updated_at = clock_timestamp()
    WHERE id = p_campaign_id;

    -- Individual deadlines and completed doctors are historical facts. Only
    -- current pending assignments without an individual deadline move here.
    UPDATE public.mandatory_campaign_assignments a
    SET applicable_due_date = p_due_date
    WHERE a.campaign_id = p_campaign_id
      AND a.hospital_id = p_hospital_id
      AND a.exited_scope_at IS NULL
      AND a.individual_due_date IS NULL
      AND EXISTS (
          SELECT 1
          FROM public.lessons l
          WHERE l.track_id = v_campaign.track_id
            AND l.deleted_at IS NULL
      )
      AND EXISTS (
          SELECT 1
          FROM public.lessons l
          WHERE l.track_id = v_campaign.track_id
            AND l.deleted_at IS NULL
            AND NOT EXISTS (
                SELECT 1
                FROM public.lesson_completions lc
                WHERE lc.hospital_id = p_hospital_id
                  AND lc.doctor_id = a.doctor_id
                  AND lc.lesson_id = l.id
            )
      );

    PERFORM public.append_mandatory_campaign_audit(
        p_audit_event_type,
        p_actor_id,
        p_hospital_id,
        p_audit_resource_type,
        p_audit_resource_id,
        p_audit_old_value,
        p_audit_new_value,
        p_audit_ip_address,
        p_audit_user_agent,
        p_audit_created_at,
        p_audit_signature
    );

    v_response := jsonb_build_object(
        'campaign_id', p_campaign_id,
        'status', v_campaign.status,
        'original_due_date', COALESCE(v_campaign.original_due_date, p_due_date),
        'current_due_date', p_due_date,
        'updated_at', clock_timestamp()
    );
    UPDATE public.idempotency_logs
    SET response = v_response
    WHERE idempotency_key = p_idempotency_key
      AND endpoint = p_endpoint;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'campaign_idempotency_response_store_failed' USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('replayed', false, 'response', v_response);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.replace_mandatory_campaign_scope_configuration(
    UUID, UUID, UUID, UUID[], UUID[], JSONB
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.replace_mandatory_campaign_scope_configuration(
    UUID, UUID, UUID, UUID[], UUID[], JSONB
) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reconcile_mandatory_campaign_scope_change(
    UUID, UUID, UUID, TIMESTAMPTZ, TEXT, TEXT
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.reconcile_mandatory_campaign_scope_change(
    UUID, UUID, UUID, TIMESTAMPTZ, TEXT, TEXT
) FROM anon, authenticated;

GRANT EXECUTE ON FUNCTION public.replace_mandatory_campaign_scope_configuration(
    UUID, UUID, UUID, UUID[], UUID[], JSONB
) TO service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_mandatory_campaign_scope_change(
    UUID, UUID, UUID, TIMESTAMPTZ, TEXT, TEXT
) TO service_role;
