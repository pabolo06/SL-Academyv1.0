-- Atomic mutations for mandatory campaign configuration.
-- Every function claims idempotency, performs the state change, appends the
-- audit row and stores the replay response in one PostgreSQL transaction.

ALTER TABLE public.mandatory_track_campaigns
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

ALTER TABLE public.mandatory_track_campaigns
    DROP CONSTRAINT IF EXISTS mandatory_track_campaigns_archived_fields_check;
ALTER TABLE public.mandatory_track_campaigns
    ADD CONSTRAINT mandatory_track_campaigns_archived_fields_check
    CHECK (status <> 'archived' OR archived_at IS NOT NULL);

-- A NULL response represents a reservation whose transaction is still
-- executing. The older idempotency migration created this column as NOT NULL,
-- which made atomic reservations fail before the campaign mutation ran.
ALTER TABLE public.idempotency_logs
    ALTER COLUMN response DROP NOT NULL;

-- Keep the resolved doctor set separate from the editable scope configuration.
-- It is rebuilt atomically whenever a draft scope is replaced.
CREATE TABLE IF NOT EXISTS public.mandatory_campaign_effective_scope (
    campaign_id UUID NOT NULL
        REFERENCES public.mandatory_track_campaigns(id) ON DELETE CASCADE,
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (campaign_id, doctor_id)
);

CREATE INDEX IF NOT EXISTS mandatory_campaign_effective_scope_hospital_doctor_idx
    ON public.mandatory_campaign_effective_scope (hospital_id, doctor_id, campaign_id);

CREATE OR REPLACE FUNCTION public.prevent_archived_campaign_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF OLD.status = 'archived'
       AND (
           NEW.status IS DISTINCT FROM OLD.status
           OR NEW.track_id IS DISTINCT FROM OLD.track_id
           OR NEW.hospital_id IS DISTINCT FROM OLD.hospital_id
           OR NEW.original_due_date IS DISTINCT FROM OLD.original_due_date
           OR NEW.current_due_date IS DISTINCT FROM OLD.current_due_date
           OR NEW.activated_at IS DISTINCT FROM OLD.activated_at
           OR NEW.activated_by IS DISTINCT FROM OLD.activated_by
           OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
           OR NEW.created_by IS DISTINCT FROM OLD.created_by
       ) THEN
        RAISE EXCEPTION 'archived_campaign_is_terminal' USING ERRCODE = 'P0002';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mandatory_track_campaigns_archived_guard
    ON public.mandatory_track_campaigns;
CREATE TRIGGER mandatory_track_campaigns_archived_guard
    BEFORE UPDATE ON public.mandatory_track_campaigns
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_archived_campaign_mutation();

-- The audit table is append-only for all roles, including service_role.
DROP TRIGGER IF EXISTS audit_immutable_update_trigger
    ON public.audit_logs_immutable;
CREATE TRIGGER audit_immutable_update_trigger
    BEFORE UPDATE ON public.audit_logs_immutable
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_audit_delete();

CREATE OR REPLACE FUNCTION public.claim_mandatory_campaign_mutation(
    p_idempotency_key TEXT,
    p_endpoint TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_reservation_id UUID;
    v_response JSONB;
BEGIN
    IF p_idempotency_key IS NULL OR btrim(p_idempotency_key) = ''
       OR p_endpoint IS NULL OR btrim(p_endpoint) = '' THEN
        RAISE EXCEPTION 'campaign_idempotency_key_required' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.idempotency_logs (idempotency_key, endpoint, response)
    VALUES (p_idempotency_key, p_endpoint, NULL)
    ON CONFLICT (idempotency_key, endpoint) DO NOTHING
    RETURNING id INTO v_reservation_id;

    -- Only the transaction that inserted the reservation may execute the
    -- mutation. A concurrent caller waits on the unique-key conflict until
    -- the winner commits, then reads its response under a row lock.
    IF v_reservation_id IS NOT NULL THEN
        RETURN jsonb_build_object('claimed', true, 'response', NULL);
    END IF;

    SELECT response
    INTO v_response
    FROM public.idempotency_logs
    WHERE idempotency_key = p_idempotency_key
      AND endpoint = p_endpoint
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'campaign_idempotency_not_found' USING ERRCODE = 'P0002';
    END IF;
    IF v_response IS NOT NULL THEN
        RETURN jsonb_build_object('claimed', false, 'response', v_response);
    END IF;

    RAISE EXCEPTION 'campaign_idempotency_in_progress' USING ERRCODE = 'P0002';
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_mandatory_campaign_manager(
    p_actor_id UUID,
    p_hospital_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = p_actor_id
          AND p.hospital_id = p_hospital_id
          AND p.role = 'manager'
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'campaign_actor_invalid' USING ERRCODE = 'P0003';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.append_mandatory_campaign_audit(
    p_event_type TEXT,
    p_actor_id UUID,
    p_hospital_id UUID,
    p_resource_type TEXT,
    p_resource_id UUID,
    p_old_value JSONB,
    p_new_value JSONB,
    p_ip_address TEXT,
    p_user_agent TEXT,
    p_created_at TEXT,
    p_signature TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.audit_logs_immutable (
        event_type,
        actor_id,
        hospital_id,
        resource_type,
        resource_id,
        old_value,
        new_value,
        ip_address,
        user_agent,
        created_at,
        signature
    )
    VALUES (
        p_event_type,
        p_actor_id,
        p_hospital_id,
        p_resource_type,
        p_resource_id,
        p_old_value,
        p_new_value,
        p_ip_address,
        p_user_agent,
        p_created_at::TIMESTAMPTZ,
        p_signature
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_mandatory_campaign(
    p_campaign_id UUID,
    p_track_id UUID,
    p_hospital_id UUID,
    p_actor_id UUID,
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

    IF NOT EXISTS (
        SELECT 1
        FROM public.tracks t
        WHERE t.id = p_track_id
          AND t.hospital_id = p_hospital_id
          AND t.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'campaign_track_not_found' USING ERRCODE = 'P0004';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM public.mandatory_track_campaigns c
        WHERE c.hospital_id = p_hospital_id
          AND c.track_id = p_track_id
          AND c.status IN ('draft', 'active')
    ) THEN
        RAISE EXCEPTION 'campaign_current_exists' USING ERRCODE = 'P0002';
    END IF;

    BEGIN
        INSERT INTO public.mandatory_track_campaigns (
            id, hospital_id, track_id, status, created_by
        )
        VALUES (p_campaign_id, p_hospital_id, p_track_id, 'draft', p_actor_id)
        RETURNING * INTO v_campaign;
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'campaign_current_exists' USING ERRCODE = 'P0002';
    END;

    PERFORM public.append_mandatory_campaign_audit(
        p_audit_event_type, p_actor_id, p_hospital_id, p_audit_resource_type,
        p_audit_resource_id, p_audit_old_value, p_audit_new_value,
        p_audit_ip_address, p_audit_user_agent, p_audit_created_at, p_audit_signature
    );

    v_response := jsonb_build_object(
        'campaign_id', v_campaign.id,
        'status', v_campaign.status,
        'created_at', v_campaign.created_at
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
    IF v_campaign.status <> 'draft' THEN
        RAISE EXCEPTION 'campaign_scope_requires_draft' USING ERRCODE = 'P0002';
    END IF;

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

    INSERT INTO public.mandatory_campaign_team_scopes (campaign_id, hospital_id, team_id, created_by)
    SELECT p_campaign_id, p_hospital_id, ids.id, p_actor_id
    FROM unnest(COALESCE(p_team_ids, ARRAY[]::UUID[])) AS ids(id);

    INSERT INTO public.mandatory_campaign_sector_scopes (campaign_id, hospital_id, sector_id, created_by)
    SELECT p_campaign_id, p_hospital_id, ids.id, p_actor_id
    FROM unnest(COALESCE(p_sector_ids, ARRAY[]::UUID[])) AS ids(id);

    INSERT INTO public.mandatory_campaign_doctor_overrides (
        campaign_id, hospital_id, doctor_id, action, created_by
    )
    SELECT p_campaign_id, p_hospital_id, overrides.doctor_id, overrides.action, p_actor_id
    FROM jsonb_to_recordset(COALESCE(p_doctor_overrides, '[]'::JSONB))
        AS overrides(doctor_id UUID, action TEXT);

    -- Resolve the effective audience as (teams UNION sectors UNION includes)
    -- MINUS excludes. UNION removes overlaps between teams and sectors, while
    -- the final NOT EXISTS gives exclude precedence over every source.
    DELETE FROM public.mandatory_campaign_effective_scope
    WHERE campaign_id = p_campaign_id
      AND hospital_id = p_hospital_id;

    INSERT INTO public.mandatory_campaign_effective_scope (
        campaign_id, hospital_id, doctor_id
    )
    WITH team_doctors AS (
        SELECT dta.doctor_id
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
          AND dta.ended_at IS NULL
    ),
    sector_doctors AS (
        SELECT dta.doctor_id
        FROM public.doctor_team_assignments dta
        JOIN public.hospital_teams t
          ON t.id = dta.team_id
         AND t.hospital_id = p_hospital_id
         AND t.is_active
         AND t.deleted_at IS NULL
        JOIN public.mandatory_campaign_sector_scopes css
          ON css.sector_id = t.sector_id
         AND css.campaign_id = p_campaign_id
         AND css.hospital_id = p_hospital_id
        JOIN public.hospital_sectors s
          ON s.id = t.sector_id
         AND s.hospital_id = p_hospital_id
         AND s.is_active
         AND s.deleted_at IS NULL
        WHERE dta.hospital_id = p_hospital_id
          AND dta.ended_at IS NULL
    ),
    included_doctors AS (
        SELECT o.doctor_id
        FROM public.mandatory_campaign_doctor_overrides o
        WHERE o.campaign_id = p_campaign_id
          AND o.hospital_id = p_hospital_id
          AND o.action = 'include'
    ),
    excluded_doctors AS (
        SELECT o.doctor_id
        FROM public.mandatory_campaign_doctor_overrides o
        WHERE o.campaign_id = p_campaign_id
          AND o.hospital_id = p_hospital_id
          AND o.action = 'exclude'
    ),
    candidate_doctors AS (
        SELECT doctor_id FROM team_doctors
        UNION
        SELECT doctor_id FROM sector_doctors
        UNION
        SELECT doctor_id FROM included_doctors
    )
    SELECT p_campaign_id, p_hospital_id, candidates.doctor_id
    FROM candidate_doctors candidates
    JOIN public.profiles p
      ON p.id = candidates.doctor_id
     AND p.hospital_id = p_hospital_id
     AND p.role = 'doctor'
     AND p.deleted_at IS NULL
    WHERE NOT EXISTS (
        SELECT 1
        FROM excluded_doctors excluded
        WHERE excluded.doctor_id = candidates.doctor_id
    );

    UPDATE public.mandatory_track_campaigns
    SET updated_at = NOW()
    WHERE id = p_campaign_id;

    PERFORM public.append_mandatory_campaign_audit(
        p_audit_event_type, p_actor_id, p_hospital_id, p_audit_resource_type,
        p_audit_resource_id, p_audit_old_value, p_audit_new_value,
        p_audit_ip_address, p_audit_user_agent, p_audit_created_at, p_audit_signature
    );

    v_response := jsonb_build_object(
        'campaign_id', p_campaign_id,
        'status', v_campaign.status,
        'updated_at', NOW()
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
        updated_at = NOW()
    WHERE id = p_campaign_id;

    PERFORM public.append_mandatory_campaign_audit(
        p_audit_event_type, p_actor_id, p_hospital_id, p_audit_resource_type,
        p_audit_resource_id, p_audit_old_value, p_audit_new_value,
        p_audit_ip_address, p_audit_user_agent, p_audit_created_at, p_audit_signature
    );

    v_response := jsonb_build_object(
        'campaign_id', p_campaign_id,
        'status', v_campaign.status,
        'original_due_date', COALESCE(v_campaign.original_due_date, p_due_date),
        'current_due_date', p_due_date,
        'updated_at', NOW()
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

CREATE OR REPLACE FUNCTION public.archive_mandatory_campaign(
    p_campaign_id UUID,
    p_hospital_id UUID,
    p_actor_id UUID,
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
    v_archived_at TIMESTAMPTZ;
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

    v_archived_at := CLOCK_TIMESTAMP();
    IF v_campaign.status = 'active' THEN
        UPDATE public.mandatory_campaign_assignments
        SET exited_scope_at = v_archived_at
        WHERE campaign_id = p_campaign_id
          AND hospital_id = p_hospital_id
          AND exited_scope_at IS NULL;
    END IF;

    UPDATE public.mandatory_track_campaigns
    SET status = 'archived',
        archived_at = v_archived_at,
        updated_at = v_archived_at
    WHERE id = p_campaign_id;

    SELECT jsonb_build_object(
        'current_count', s.current_count,
        'completed_count', s.completed_count,
        'pending_count', s.pending_count,
        'exited_count', s.exited_count
    )
    INTO v_summary
    FROM public.get_mandatory_campaign_assignment_summary(p_campaign_id, p_hospital_id) s;
    v_summary := COALESCE(
        v_summary,
        jsonb_build_object(
            'current_count', 0,
            'completed_count', 0,
            'pending_count', 0,
            'exited_count', 0
        )
    );

    PERFORM public.append_mandatory_campaign_audit(
        p_audit_event_type, p_actor_id, p_hospital_id, p_audit_resource_type,
        p_audit_resource_id, p_audit_old_value, p_audit_new_value,
        p_audit_ip_address, p_audit_user_agent, p_audit_created_at, p_audit_signature
    );

    v_response := jsonb_build_object(
        'id', p_campaign_id,
        'status', 'archived',
        'archived_at', v_archived_at,
        'original_due_date', v_campaign.original_due_date,
        'current_due_date', v_campaign.current_due_date,
        'assignment_summary', v_summary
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

REVOKE EXECUTE ON FUNCTION public.claim_mandatory_campaign_mutation(TEXT, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.claim_mandatory_campaign_mutation(TEXT, TEXT)
    FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.assert_mandatory_campaign_manager(UUID, UUID) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.assert_mandatory_campaign_manager(UUID, UUID)
    FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.append_mandatory_campaign_audit(
    TEXT, UUID, UUID, TEXT, UUID, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.append_mandatory_campaign_audit(
    TEXT, UUID, UUID, TEXT, UUID, JSONB, JSONB, TEXT, TEXT, TEXT, TEXT
) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.create_mandatory_campaign(
    UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB, TEXT,
    TEXT, TEXT, TEXT
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.create_mandatory_campaign(
    UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB, TEXT,
    TEXT, TEXT, TEXT
) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.replace_mandatory_campaign_scope(
    UUID, UUID, UUID, UUID[], UUID[], JSONB, TEXT, TEXT, TEXT, TEXT, UUID,
    JSONB, JSONB, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.replace_mandatory_campaign_scope(
    UUID, UUID, UUID, UUID[], UUID[], JSONB, TEXT, TEXT, TEXT, TEXT, UUID,
    JSONB, JSONB, TEXT, TEXT, TEXT, TEXT
) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.update_mandatory_campaign_due_date(
    UUID, UUID, UUID, DATE, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB,
    TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.update_mandatory_campaign_due_date(
    UUID, UUID, UUID, DATE, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB,
    TEXT, TEXT, TEXT, TEXT
) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.archive_mandatory_campaign(
    UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB, TEXT, TEXT,
    TEXT, TEXT
) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.archive_mandatory_campaign(
    UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB, TEXT, TEXT,
    TEXT, TEXT
) FROM anon, authenticated;

ALTER TABLE public.mandatory_campaign_effective_scope ENABLE ROW LEVEL SECURITY;

CREATE POLICY mandatory_campaign_effective_scope_select
    ON public.mandatory_campaign_effective_scope FOR SELECT
    TO authenticated
    USING (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    );

REVOKE INSERT, UPDATE, DELETE
    ON public.mandatory_campaign_effective_scope
    FROM authenticated;
REVOKE ALL
    ON public.mandatory_campaign_effective_scope
    FROM anon;
GRANT SELECT
    ON public.mandatory_campaign_effective_scope
    TO authenticated;
GRANT ALL
    ON public.mandatory_campaign_effective_scope
    TO service_role;

GRANT EXECUTE ON FUNCTION public.replace_mandatory_campaign_scope(
    UUID, UUID, UUID, UUID[], UUID[], JSONB, TEXT, TEXT, TEXT, TEXT, UUID,
    JSONB, JSONB, TEXT, TEXT, TEXT, TEXT
) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_mandatory_campaign(
    UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB, TEXT,
    TEXT, TEXT, TEXT
) TO service_role;
GRANT EXECUTE ON FUNCTION public.update_mandatory_campaign_due_date(
    UUID, UUID, UUID, DATE, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB,
    TEXT, TEXT, TEXT, TEXT
) TO service_role;
GRANT EXECUTE ON FUNCTION public.archive_mandatory_campaign(
    UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB, TEXT, TEXT,
    TEXT, TEXT
) TO service_role;
