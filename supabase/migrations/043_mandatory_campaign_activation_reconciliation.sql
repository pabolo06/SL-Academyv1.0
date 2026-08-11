-- Explicit campaign activation and temporal reconciliation.
-- Team membership remains the source of truth. No trigger is added to
-- doctor_team_assignments; the TeamService mutation RPC calls reconciliation
-- in the same transaction after changing the membership row.

CREATE TABLE IF NOT EXISTS public.mandatory_campaign_reconciliation_events (
    event_id UUID PRIMARY KEY,
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    event_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS mandatory_campaign_reconciliation_events_order_idx
    ON public.mandatory_campaign_reconciliation_events (
        hospital_id, doctor_id, event_at DESC, event_id DESC
    );

CREATE TABLE IF NOT EXISTS public.mandatory_campaign_reconciliation_cursors (
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    last_event_at TIMESTAMPTZ NOT NULL,
    last_event_id UUID NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (hospital_id, doctor_id)
);

ALTER TABLE public.mandatory_campaign_reconciliation_cursors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mandatory_campaign_reconciliation_cursors FROM anon, authenticated;
GRANT ALL ON public.mandatory_campaign_reconciliation_cursors TO service_role;

ALTER TABLE public.mandatory_campaign_reconciliation_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mandatory_campaign_reconciliation_events FROM anon, authenticated;
GRANT ALL ON public.mandatory_campaign_reconciliation_events TO service_role;

-- The profile tenant/role guard applies to both the individual and
-- team/sector source branches.
CREATE OR REPLACE FUNCTION public.mandatory_campaign_doctor_is_eligible(
    p_campaign_id UUID,
    p_hospital_id UUID,
    p_doctor_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = p_doctor_id
          AND p.hospital_id = p_hospital_id
          AND p.role = 'doctor'
          AND p.deleted_at IS NULL
          AND NOT EXISTS (
              SELECT 1
              FROM public.mandatory_campaign_doctor_overrides o
              WHERE o.campaign_id = p_campaign_id
                AND o.hospital_id = p_hospital_id
                AND o.doctor_id = p_doctor_id
                AND o.action = 'exclude'
          )
          AND (
              EXISTS (
                  SELECT 1
                  FROM public.mandatory_campaign_doctor_overrides o
                  WHERE o.campaign_id = p_campaign_id
                    AND o.hospital_id = p_hospital_id
                    AND o.doctor_id = p_doctor_id
                    AND o.action = 'include'
              )
              OR EXISTS (
                  SELECT 1
                  FROM public.doctor_team_assignments dta
                  JOIN public.hospital_teams t
                    ON t.id = dta.team_id
                   AND t.hospital_id = p_hospital_id
                   AND t.is_active
                   AND t.deleted_at IS NULL
                  JOIN public.mandatory_campaign_team_scopes cts
                    ON cts.team_id = t.id
                   AND cts.campaign_id = p_campaign_id
                   AND cts.hospital_id = p_hospital_id
                  WHERE dta.hospital_id = p_hospital_id
                    AND dta.doctor_id = p_doctor_id
                    AND dta.ended_at IS NULL
              )
              OR EXISTS (
                  SELECT 1
                  FROM public.doctor_team_assignments dta
                  JOIN public.hospital_teams t
                    ON t.id = dta.team_id
                   AND t.hospital_id = p_hospital_id
                   AND t.is_active
                   AND t.deleted_at IS NULL
                  JOIN public.hospital_sectors s
                    ON s.id = t.sector_id
                   AND s.hospital_id = p_hospital_id
                   AND s.is_active
                   AND s.deleted_at IS NULL
                  JOIN public.mandatory_campaign_sector_scopes css
                    ON css.sector_id = t.sector_id
                   AND css.campaign_id = p_campaign_id
                   AND css.hospital_id = p_hospital_id
                  WHERE dta.hospital_id = p_hospital_id
                    AND dta.doctor_id = p_doctor_id
                    AND dta.ended_at IS NULL
              )
          )
    );
$$;

CREATE OR REPLACE FUNCTION public.refresh_mandatory_campaign_effective_scope(
    p_campaign_id UUID,
    p_hospital_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    DELETE FROM public.mandatory_campaign_effective_scope
    WHERE campaign_id = p_campaign_id
      AND hospital_id = p_hospital_id;

    INSERT INTO public.mandatory_campaign_effective_scope (campaign_id, hospital_id, doctor_id)
    SELECT p_campaign_id, p_hospital_id, p.id
    FROM public.profiles p
    WHERE p.hospital_id = p_hospital_id
      AND p.role = 'doctor'
      AND p.deleted_at IS NULL
      AND public.mandatory_campaign_doctor_is_eligible(p_campaign_id, p_hospital_id, p.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_mandatory_campaign(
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
    v_activated_at TIMESTAMPTZ;
    v_assignment public.mandatory_campaign_assignments;
    v_candidate RECORD;
    v_entered_scope_at TIMESTAMPTZ;
    v_individual_due_date DATE;
    v_summary JSONB;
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
        RAISE EXCEPTION 'campaign_already_archived' USING ERRCODE = 'P0002';
    END IF;
    IF v_campaign.status <> 'draft' THEN
        RAISE EXCEPTION 'campaign_already_active' USING ERRCODE = 'P0002';
    END IF;
    IF p_due_date IS NULL OR p_due_date < CURRENT_DATE THEN
        RAISE EXCEPTION 'campaign_due_date_in_past' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.mandatory_campaign_team_scopes s
        WHERE s.campaign_id = p_campaign_id
          AND s.hospital_id = p_hospital_id
    )
    AND NOT EXISTS (
        SELECT 1
        FROM public.mandatory_campaign_sector_scopes s
        WHERE s.campaign_id = p_campaign_id
          AND s.hospital_id = p_hospital_id
    )
    AND NOT EXISTS (
        SELECT 1
        FROM public.mandatory_campaign_doctor_overrides o
        WHERE o.campaign_id = p_campaign_id
          AND o.hospital_id = p_hospital_id
          AND o.action = 'include'
    ) THEN
        RAISE EXCEPTION 'campaign_activation_requires_scope' USING ERRCODE = 'P0001';
    END IF;

    v_activated_at := clock_timestamp();
    UPDATE public.mandatory_track_campaigns
    SET status = 'active',
        original_due_date = p_due_date,
        current_due_date = p_due_date,
        activated_at = v_activated_at,
        activated_by = p_actor_id,
        updated_at = v_activated_at
    WHERE id = p_campaign_id;

    PERFORM public.refresh_mandatory_campaign_effective_scope(p_campaign_id, p_hospital_id);

    FOR v_candidate IN
        SELECT e.doctor_id, v_activated_at AS entered_scope_at
        FROM public.mandatory_campaign_effective_scope e
        WHERE e.campaign_id = p_campaign_id
          AND e.hospital_id = p_hospital_id
        GROUP BY e.doctor_id
        ORDER BY e.doctor_id
    LOOP
        v_entered_scope_at := v_candidate.entered_scope_at;
        v_individual_due_date := NULL;
        IF v_entered_scope_at::DATE > p_due_date THEN
            v_individual_due_date := v_entered_scope_at::DATE
                + (p_due_date - v_activated_at::DATE);
        END IF;

        INSERT INTO public.mandatory_campaign_assignments (
            hospital_id, campaign_id, doctor_id, entered_scope_at,
            individual_due_date, applicable_due_date
        )
        SELECT p_hospital_id, p_campaign_id, e.doctor_id, v_entered_scope_at,
               v_individual_due_date,
               COALESCE(v_individual_due_date, p_due_date)
        FROM public.mandatory_campaign_effective_scope e
        WHERE e.campaign_id = p_campaign_id
          AND e.hospital_id = p_hospital_id
          AND e.doctor_id = v_candidate.doctor_id
        RETURNING * INTO v_assignment;

        IF FOUND THEN
            PERFORM public.append_mandatory_campaign_audit(
                'mandatory_campaign_assignment_created', p_actor_id, p_hospital_id,
                'mandatory_campaign_assignment', v_assignment.id,
                NULL,
                jsonb_build_object(
                    'campaign_id', p_campaign_id,
                    'doctor_id', v_assignment.doctor_id,
                    'entered_scope_at', v_assignment.entered_scope_at,
                    'applicable_due_date', v_assignment.applicable_due_date
                ),
                p_audit_ip_address, p_audit_user_agent, p_audit_created_at,
                COALESCE(p_audit_signature, 'campaign-reconciliation')
            );
        END IF;
    END LOOP;

    PERFORM public.append_mandatory_campaign_audit(
        p_audit_event_type, p_actor_id, p_hospital_id, p_audit_resource_type,
        p_audit_resource_id, p_audit_old_value, p_audit_new_value,
        p_audit_ip_address, p_audit_user_agent, p_audit_created_at, p_audit_signature
    );

    SELECT jsonb_build_object(
        'current_count', s.current_count,
        'completed_count', s.completed_count,
        'pending_count', s.pending_count,
        'exited_count', s.exited_count
    )
    INTO v_summary
    FROM public.get_mandatory_campaign_assignment_summary(p_campaign_id, p_hospital_id) s;

    SELECT *
    INTO v_campaign
    FROM public.mandatory_track_campaigns
    WHERE id = p_campaign_id
      AND hospital_id = p_hospital_id;

    v_response := jsonb_build_object(
        'id', v_campaign.id,
        'campaign_id', v_campaign.id,
        'hospital_id', v_campaign.hospital_id,
        'track_id', v_campaign.track_id,
        'track_title', COALESCE((
            SELECT t.title
            FROM public.tracks t
            WHERE t.id = v_campaign.track_id
              AND t.hospital_id = p_hospital_id
        ), ''),
        'status', v_campaign.status,
        'original_due_date', v_campaign.original_due_date,
        'current_due_date', v_campaign.current_due_date,
        'activated_at', v_campaign.activated_at,
        'activated_by', v_campaign.activated_by,
        'archived_at', v_campaign.archived_at,
        'created_by', v_campaign.created_by,
        'created_at', v_campaign.created_at,
        'updated_at', v_campaign.updated_at,
        'team_scopes', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object('team_id', s.team_id, 'team_name', t.name)
                ORDER BY s.team_id
            )
            FROM public.mandatory_campaign_team_scopes s
            JOIN public.hospital_teams t ON t.id = s.team_id
            WHERE s.campaign_id = p_campaign_id
              AND s.hospital_id = p_hospital_id
        ), '[]'::JSONB),
        'sector_scopes', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object('sector_id', s.sector_id, 'sector_name', h.name)
                ORDER BY s.sector_id
            )
            FROM public.mandatory_campaign_sector_scopes s
            JOIN public.hospital_sectors h ON h.id = s.sector_id
            WHERE s.campaign_id = p_campaign_id
              AND s.hospital_id = p_hospital_id
        ), '[]'::JSONB),
        'doctor_overrides', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object('doctor_id', o.doctor_id, 'action', o.action)
                ORDER BY o.doctor_id
            )
            FROM public.mandatory_campaign_doctor_overrides o
            WHERE o.campaign_id = p_campaign_id
              AND o.hospital_id = p_hospital_id
        ), '[]'::JSONB),
        'assignment_summary', COALESCE(
            v_summary,
            jsonb_build_object(
                'current_count', 0,
                'completed_count', 0,
                'pending_count', 0,
                'exited_count', 0
            )
        )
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

CREATE OR REPLACE FUNCTION public.reconcile_mandatory_campaigns_for_doctor(
    p_hospital_id UUID,
    p_actor_id UUID,
    p_doctor_id UUID,
    p_event_id UUID,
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
    v_assignment public.mandatory_campaign_assignments;
    v_entered_scope_at TIMESTAMPTZ;
    v_individual_due_date DATE;
    v_is_eligible BOOLEAN;
    v_has_assignment BOOLEAN;
    v_campaign_count INTEGER;
    v_created_count INTEGER := 0;
    v_closed_count INTEGER := 0;
    v_cursor_event_id UUID;
    v_latest_event_at TIMESTAMPTZ;
    v_latest_event_id UUID;
BEGIN
    PERFORM public.assert_mandatory_campaign_manager(p_actor_id, p_hospital_id);
    IF p_event_id IS NULL OR p_event_at IS NULL THEN
        RAISE EXCEPTION 'campaign_reconciliation_event_required' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = p_doctor_id
          AND p.hospital_id = p_hospital_id
          AND p.role = 'doctor'
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'campaign_reconciliation_doctor_invalid' USING ERRCODE = 'P0004';
    END IF;

    INSERT INTO public.mandatory_campaign_reconciliation_events (
        event_id, hospital_id, doctor_id, event_at
    )
    VALUES (p_event_id, p_hospital_id, p_doctor_id, p_event_at)
    ON CONFLICT (event_id) DO NOTHING;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('processed', false, 'created_count', 0, 'closed_count', 0);
    END IF;

    SELECT e.event_at, e.event_id
    INTO v_latest_event_at, v_latest_event_id
    FROM public.mandatory_campaign_reconciliation_events e
    WHERE e.hospital_id = p_hospital_id
      AND e.doctor_id = p_doctor_id
      AND e.event_id <> p_event_id
    ORDER BY e.event_at DESC, e.event_id DESC
    LIMIT 1;
    IF FOUND AND (p_event_at, p_event_id) < (v_latest_event_at, v_latest_event_id) THEN
        RETURN jsonb_build_object('processed', false, 'created_count', 0, 'closed_count', 0);
    END IF;

    INSERT INTO public.mandatory_campaign_reconciliation_cursors (
        hospital_id, doctor_id, last_event_at, last_event_id
    )
    VALUES (p_hospital_id, p_doctor_id, p_event_at, p_event_id)
    ON CONFLICT (hospital_id, doctor_id) DO UPDATE
    SET last_event_at = EXCLUDED.last_event_at,
        last_event_id = EXCLUDED.last_event_id,
        updated_at = clock_timestamp()
    WHERE (EXCLUDED.last_event_at, EXCLUDED.last_event_id)
        > (mandatory_campaign_reconciliation_cursors.last_event_at,
           mandatory_campaign_reconciliation_cursors.last_event_id)
    RETURNING last_event_id INTO v_cursor_event_id;

    IF v_cursor_event_id IS NULL THEN
        RETURN jsonb_build_object('processed', false, 'created_count', 0, 'closed_count', 0);
    END IF;

    SELECT COUNT(*)
    INTO v_campaign_count
    FROM public.mandatory_track_campaigns c
    WHERE c.hospital_id = p_hospital_id
      AND c.status = 'active';
    IF v_campaign_count > 100 THEN
        RAISE EXCEPTION 'campaign_reconciliation_batch_limit' USING ERRCODE = 'P0001';
    END IF;

    -- The canonical event order is event_at ASC, event_id ASC. The TeamService
    -- RPC supplies both values from the same database transaction.
    FOR v_campaign IN
        SELECT c.*
        FROM public.mandatory_track_campaigns c
        WHERE c.hospital_id = p_hospital_id
          AND c.status = 'active'
        ORDER BY c.activated_at, c.id
        FOR UPDATE
    LOOP
        IF p_event_at < v_campaign.activated_at THEN
            CONTINUE;
        END IF;

        SELECT *
        INTO v_assignment
        FROM public.mandatory_campaign_assignments a
        WHERE a.campaign_id = v_campaign.id
          AND a.hospital_id = p_hospital_id
          AND a.doctor_id = p_doctor_id
          AND a.exited_scope_at IS NULL
        ORDER BY a.entered_scope_at DESC, a.id DESC
        LIMIT 1
        FOR UPDATE;
        v_has_assignment := FOUND;
        v_is_eligible := public.mandatory_campaign_doctor_is_eligible(
            v_campaign.id, p_hospital_id, p_doctor_id
        );

        IF v_is_eligible THEN
            IF NOT v_has_assignment THEN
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
                    p_hospital_id, v_campaign.id, p_doctor_id, v_entered_scope_at,
                    v_individual_due_date,
                    COALESCE(v_individual_due_date, v_campaign.current_due_date)
                )
                RETURNING * INTO v_assignment;
                v_created_count := v_created_count + 1;

                PERFORM public.append_mandatory_campaign_audit(
                    'mandatory_campaign_assignment_created', p_actor_id, p_hospital_id,
                    'mandatory_campaign_assignment', v_assignment.id, NULL,
                    jsonb_build_object(
                        'campaign_id', v_campaign.id,
                        'doctor_id', p_doctor_id,
                        'entered_scope_at', v_assignment.entered_scope_at,
                        'applicable_due_date', v_assignment.applicable_due_date
                    ), p_ip_address, p_user_agent,
                    clock_timestamp()::TEXT, 'campaign-reconciliation'
                );
            END IF;
        ELSIF v_has_assignment AND v_assignment.entered_scope_at <= p_event_at THEN
            UPDATE public.mandatory_campaign_assignments
            SET exited_scope_at = p_event_at
            WHERE id = v_assignment.id
            RETURNING * INTO v_assignment;
            v_closed_count := v_closed_count + 1;

            PERFORM public.append_mandatory_campaign_audit(
                'mandatory_campaign_assignment_ended', p_actor_id, p_hospital_id,
                'mandatory_campaign_assignment', v_assignment.id,
                jsonb_build_object('exited_scope_at', NULL),
                jsonb_build_object(
                    'campaign_id', v_campaign.id,
                    'doctor_id', p_doctor_id,
                    'exited_scope_at', v_assignment.exited_scope_at
                ), p_ip_address, p_user_agent,
                clock_timestamp()::TEXT, 'campaign-reconciliation'
            );
        END IF;

        PERFORM public.refresh_mandatory_campaign_effective_scope(v_campaign.id, p_hospital_id);
    END LOOP;

    RETURN jsonb_build_object(
        'processed', true,
        'created_count', v_created_count,
        'closed_count', v_closed_count
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.mutate_doctor_team_assignment(
    p_operation TEXT,
    p_assignment_id UUID,
    p_hospital_id UUID,
    p_team_id UUID,
    p_doctor_id UUID,
    p_role TEXT,
    p_is_primary BOOLEAN,
    p_actor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_assignment public.doctor_team_assignments;
    v_event_at TIMESTAMPTZ := clock_timestamp();
    v_reconciliation JSONB;
BEGIN
    PERFORM public.assert_mandatory_campaign_manager(p_actor_id, p_hospital_id);
    IF p_operation NOT IN ('create', 'update', 'remove') THEN
        RAISE EXCEPTION 'team_assignment_operation_invalid' USING ERRCODE = 'P0001';
    END IF;

    IF p_operation = 'create' THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.hospital_teams t
            WHERE t.id = p_team_id AND t.hospital_id = p_hospital_id
              AND t.is_active AND t.deleted_at IS NULL
        ) THEN
            RAISE EXCEPTION 'team_not_found' USING ERRCODE = 'P0004';
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = p_doctor_id AND p.hospital_id = p_hospital_id
              AND p.role = 'doctor' AND p.deleted_at IS NULL
        ) THEN
            RAISE EXCEPTION 'doctor_not_found' USING ERRCODE = 'P0004';
        END IF;
        IF EXISTS (
            SELECT 1 FROM public.doctor_team_assignments dta
            WHERE dta.hospital_id = p_hospital_id AND dta.doctor_id = p_doctor_id
              AND dta.team_id = p_team_id AND dta.ended_at IS NULL
        ) THEN
            RAISE EXCEPTION 'team_assignment_already_exists' USING ERRCODE = 'P0002';
        END IF;

        IF p_is_primary THEN
            UPDATE public.doctor_team_assignments
            SET is_primary = false, updated_at = v_event_at
            WHERE hospital_id = p_hospital_id AND doctor_id = p_doctor_id
              AND is_primary AND ended_at IS NULL;
        END IF;

        INSERT INTO public.doctor_team_assignments (
            hospital_id, doctor_id, team_id, role, is_primary,
            assigned_by, started_at, created_at, updated_at
        )
        VALUES (
            p_hospital_id, p_doctor_id, p_team_id, COALESCE(p_role, 'member'),
            COALESCE(p_is_primary, false), p_actor_id, v_event_at, v_event_at, v_event_at
        )
        RETURNING * INTO v_assignment;
    ELSIF p_operation = 'update' THEN
        SELECT * INTO v_assignment
        FROM public.doctor_team_assignments dta
        WHERE dta.id = p_assignment_id AND dta.hospital_id = p_hospital_id
          AND dta.team_id = p_team_id AND dta.ended_at IS NULL
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'team_assignment_not_found' USING ERRCODE = 'P0004';
        END IF;
        IF COALESCE(p_is_primary, v_assignment.is_primary) THEN
            UPDATE public.doctor_team_assignments
            SET is_primary = false, updated_at = v_event_at
            WHERE hospital_id = p_hospital_id AND doctor_id = v_assignment.doctor_id
              AND id <> v_assignment.id AND is_primary AND ended_at IS NULL;
        END IF;
        UPDATE public.doctor_team_assignments
        SET role = COALESCE(p_role, role),
            is_primary = COALESCE(p_is_primary, is_primary),
            updated_at = v_event_at
        WHERE id = v_assignment.id
        RETURNING * INTO v_assignment;
    ELSE
        SELECT * INTO v_assignment
        FROM public.doctor_team_assignments dta
        WHERE dta.id = p_assignment_id AND dta.hospital_id = p_hospital_id
          AND dta.team_id = p_team_id AND dta.ended_at IS NULL
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'team_assignment_not_found' USING ERRCODE = 'P0004';
        END IF;
        UPDATE public.doctor_team_assignments
        SET ended_at = v_event_at, updated_at = v_event_at
        WHERE id = v_assignment.id
        RETURNING * INTO v_assignment;
    END IF;

    SELECT public.reconcile_mandatory_campaigns_for_doctor(
        p_hospital_id, p_actor_id, v_assignment.doctor_id, gen_random_uuid(), v_event_at
    ) INTO v_reconciliation;

    RETURN jsonb_build_object(
        'assignment', to_jsonb(v_assignment),
        'event_at', v_event_at,
        'reconciliation', v_reconciliation
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.mandatory_campaign_doctor_is_eligible(UUID, UUID, UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.refresh_mandatory_campaign_effective_scope(UUID, UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.activate_mandatory_campaign(
    UUID, UUID, UUID, DATE, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reconcile_mandatory_campaigns_for_doctor(
    UUID, UUID, UUID, UUID, TIMESTAMPTZ, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mutate_doctor_team_assignment(
    TEXT, UUID, UUID, UUID, UUID, TEXT, BOOLEAN, UUID
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.activate_mandatory_campaign(
    UUID, UUID, UUID, DATE, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT
) TO service_role;
GRANT EXECUTE ON FUNCTION public.mutate_doctor_team_assignment(
    TEXT, UUID, UUID, UUID, UUID, TEXT, BOOLEAN, UUID
) TO service_role;
