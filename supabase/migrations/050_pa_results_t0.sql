-- Temporal T0 evaluator for mandatory campaign and hospital sector.
-- The evaluator is synchronous, deterministic and append-only: once a T0 row
-- exists, later events can only return that row and never recalculate it.

-- The evaluator reads historical assignment intervals and completion timestamps
-- repeatedly. These indexes keep the synchronous path bounded to the tenant,
-- campaign, doctor and lesson dimensions.
CREATE INDEX IF NOT EXISTS mandatory_campaign_assignments_t0_temporal_idx
    ON public.mandatory_campaign_assignments (
        hospital_id, campaign_id, doctor_id, entered_scope_at, exited_scope_at
    );

CREATE INDEX IF NOT EXISTS doctor_team_assignments_t0_temporal_idx
    ON public.doctor_team_assignments (
        hospital_id, doctor_id, team_id, started_at, ended_at
    );

CREATE INDEX IF NOT EXISTS lesson_completions_t0_temporal_idx
    ON public.lesson_completions (hospital_id, doctor_id, lesson_id, completed_at);

CREATE INDEX IF NOT EXISTS mandatory_campaign_reconciliation_events_t0_order_idx
    ON public.mandatory_campaign_reconciliation_events (hospital_id, event_at, event_id);

CREATE INDEX IF NOT EXISTS mandatory_campaign_doctor_overrides_t0_temporal_idx
    ON public.mandatory_campaign_doctor_overrides (
        hospital_id, campaign_id, doctor_id, updated_at, action
    );

CREATE OR REPLACE FUNCTION public.get_mandatory_campaign_sector_t0_metrics(
    p_hospital_id UUID,
    p_campaign_id UUID,
    p_sector_id UUID
)
RETURNS TABLE (
    event_id UUID,
    effective_at TIMESTAMPTZ,
    eligible_count INTEGER,
    completed_count INTEGER,
    adherence_percentage NUMERIC(12, 6)
)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
    WITH campaign_context AS (
        SELECT c.track_id, c.activated_at
        FROM public.mandatory_track_campaigns c
        WHERE c.id = p_campaign_id
          AND c.hospital_id = p_hospital_id
          AND c.status = 'active'
    ),
    event_candidates AS (
        SELECT lc.id AS event_id, lc.completed_at AS effective_at
        FROM public.lesson_completions lc
        JOIN public.lessons l ON l.id = lc.lesson_id
        JOIN campaign_context c ON true
        WHERE lc.hospital_id = p_hospital_id
          AND l.track_id = c.track_id
          AND l.deleted_at IS NULL
          AND lc.completed_at >= c.activated_at

        UNION ALL

        SELECT e.event_id, e.event_at
        FROM public.mandatory_campaign_reconciliation_events e
        JOIN campaign_context c ON true
        WHERE e.hospital_id = p_hospital_id
          AND e.event_at >= c.activated_at

        UNION ALL

        SELECT p_campaign_id, c.activated_at
        FROM campaign_context c
    ),
    distinct_events AS (
        SELECT DISTINCT event_id, effective_at
        FROM event_candidates
        WHERE event_id IS NOT NULL
          AND effective_at IS NOT NULL
    ),
    eligible_doctors AS (
        SELECT DISTINCT e.event_id, e.effective_at, p.id AS doctor_id
        FROM distinct_events e
        JOIN public.profiles p
          ON p.hospital_id = p_hospital_id
         AND p.role = 'doctor'
         AND p.created_at <= e.effective_at
         AND (p.deleted_at IS NULL OR p.deleted_at > e.effective_at)
        WHERE NOT EXISTS (
            SELECT 1
            FROM public.mandatory_campaign_doctor_overrides o
            WHERE o.campaign_id = p_campaign_id
              AND o.hospital_id = p_hospital_id
              AND o.doctor_id = p.id
              AND o.action = 'exclude'
              AND o.updated_at <= e.effective_at
        )
        AND EXISTS (
            -- Assignment history is the temporal materialization of the
            -- campaign effective scope: it is created from team/sector scope
            -- or an explicit include and closed by reconciliation events.
            SELECT 1
            FROM public.mandatory_campaign_assignments a
            WHERE a.hospital_id = p_hospital_id
              AND a.campaign_id = p_campaign_id
              AND a.doctor_id = p.id
              AND a.entered_scope_at <= e.effective_at
              AND (a.exited_scope_at IS NULL OR a.exited_scope_at > e.effective_at)
        )
        AND EXISTS (
            -- A sector is derived from the doctor's historical team
            -- assignment. This keeps a doctor counted once even with multiple
            -- teams and permits an include outside campaign team/sector scope.
            SELECT 1
            FROM public.doctor_team_assignments dta
            JOIN public.hospital_teams t
              ON t.id = dta.team_id
             AND t.hospital_id = p_hospital_id
             AND t.sector_id = p_sector_id
             AND t.created_at <= e.effective_at
             AND (t.deleted_at IS NULL OR t.deleted_at > e.effective_at)
             AND t.is_active
            JOIN public.hospital_sectors s
              ON s.id = t.sector_id
             AND s.hospital_id = p_hospital_id
             AND s.created_at <= e.effective_at
             AND (s.deleted_at IS NULL OR s.deleted_at > e.effective_at)
             AND s.is_active
            WHERE dta.hospital_id = p_hospital_id
              AND dta.doctor_id = p.id
              AND dta.started_at <= e.effective_at
              AND (dta.ended_at IS NULL OR dta.ended_at > e.effective_at)
        )
        AND (
            -- Keep the explicit include branch visible in the temporal rule:
            -- it bypasses campaign organizational scopes, but never bypasses
            -- the active doctor and active team/sector requirements above.
            EXISTS (
                SELECT 1
                FROM public.mandatory_campaign_doctor_overrides o
                WHERE o.campaign_id = p_campaign_id
                  AND o.hospital_id = p_hospital_id
                  AND o.doctor_id = p.id
                  AND o.action = 'include'
                  AND o.updated_at <= e.effective_at
            )
            OR EXISTS (
                SELECT 1
                FROM public.mandatory_campaign_assignments a
                WHERE a.hospital_id = p_hospital_id
                  AND a.campaign_id = p_campaign_id
                  AND a.doctor_id = p.id
                  AND a.entered_scope_at <= e.effective_at
                  AND (a.exited_scope_at IS NULL OR a.exited_scope_at > e.effective_at)
            )
        )
    ),
    event_metrics AS (
        SELECT
            e.event_id,
            e.effective_at,
            COUNT(ed.doctor_id)::INTEGER AS eligible_count,
            COUNT(ed.doctor_id) FILTER (
                WHERE NOT EXISTS (
                    SELECT 1
                    FROM public.lessons l
                    JOIN campaign_context c ON true
                    WHERE l.track_id = c.track_id
                      AND l.deleted_at IS NULL
                      AND NOT EXISTS (
                          SELECT 1
                          FROM public.lesson_completions lc
                          WHERE lc.hospital_id = p_hospital_id
                            AND lc.doctor_id = ed.doctor_id
                            AND lc.lesson_id = l.id
                            AND lc.completed_at <= e.effective_at
                      )
                )
            )::INTEGER AS completed_count
        FROM distinct_events e
        LEFT JOIN eligible_doctors ed
          ON ed.event_id = e.event_id
         AND ed.effective_at = e.effective_at
        GROUP BY e.event_id, e.effective_at
    )
    SELECT
        m.event_id,
        m.effective_at,
        m.eligible_count,
        m.completed_count,
        (m.completed_count::NUMERIC * 100 / NULLIF(m.eligible_count, 0))::NUMERIC(12, 6)
    FROM event_metrics m;
$$;

CREATE OR REPLACE FUNCTION public.evaluate_t0_after_reconciliation_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_campaign RECORD;
    v_sector RECORD;
    v_actor_id UUID;
BEGIN
    -- Reconciliation events are deferred until the surrounding mutation has
    -- finished changing team membership and campaign assignments. This makes
    -- include-only campaigns observable without evaluating a half-written
    -- population, while keeping the entire mutation transaction synchronous.
    FOR v_campaign IN
        SELECT c.id, c.hospital_id, c.activated_by
        FROM public.mandatory_track_campaigns c
        WHERE c.hospital_id = NEW.hospital_id
          AND c.status = 'active'
        ORDER BY c.id
    LOOP
        v_actor_id := v_campaign.activated_by;
        IF NOT EXISTS (
            SELECT 1
            FROM public.profiles p
            WHERE p.id = v_actor_id
              AND p.hospital_id = v_campaign.hospital_id
              AND p.role IN ('manager', 'doctor')
              AND p.deleted_at IS NULL
        ) THEN
            v_actor_id := NEW.doctor_id;
        END IF;

        FOR v_sector IN
            SELECT DISTINCT s.id AS sector_id
            FROM public.hospital_sectors s
            WHERE s.hospital_id = NEW.hospital_id
              AND (
                  EXISTS (
                      SELECT 1
                      FROM public.mandatory_campaign_sector_scopes css
                      WHERE css.campaign_id = v_campaign.id
                        AND css.hospital_id = v_campaign.hospital_id
                        AND css.sector_id = s.id
                  )
                  OR EXISTS (
                      SELECT 1
                      FROM public.mandatory_campaign_team_scopes cts
                      JOIN public.hospital_teams t ON t.id = cts.team_id
                      WHERE cts.campaign_id = v_campaign.id
                        AND cts.hospital_id = v_campaign.hospital_id
                        AND t.hospital_id = v_campaign.hospital_id
                        AND t.sector_id = s.id
                  )
                  OR EXISTS (
                      SELECT 1
                      FROM public.doctor_team_assignments dta
                      JOIN public.hospital_teams t ON t.id = dta.team_id
                      WHERE dta.hospital_id = NEW.hospital_id
                        AND dta.doctor_id = NEW.doctor_id
                        AND dta.ended_at IS NULL
                        AND t.hospital_id = NEW.hospital_id
                        AND t.sector_id = s.id
                        AND t.is_active
                        AND t.deleted_at IS NULL
                  )
              )
            ORDER BY s.id
        LOOP
            PERFORM public.evaluate_mandatory_campaign_sector_t0(
                v_campaign.hospital_id,
                v_campaign.id,
                v_sector.sector_id,
                v_actor_id
            );
        END LOOP;
    END LOOP;
    RETURN NEW;
END;
$$;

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
    -- T0 is evaluated synchronously and must remain bounded. Any exception
    -- aborts the surrounding transaction, so no partial snapshot or audit row
    -- can survive a timeout or validation failure.
    PERFORM set_config('statement_timeout', '30s', true);
    IF p_hospital_id IS NULL OR p_campaign_id IS NULL OR p_sector_id IS NULL
       OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'pa_t0_context_required' USING ERRCODE = 'P0001';
    END IF;
    IF (SELECT auth.uid()) IS NOT NULL
       AND (SELECT auth.uid()) IS DISTINCT FROM p_actor_id THEN
        RAISE EXCEPTION 'pa_t0_actor_mismatch' USING ERRCODE = '42501';
    END IF;

    -- Advisory locks are transaction-scoped and use the complete tenant
    -- context, so unrelated hospitals, campaigns or sectors do not block one
    -- another while the unique primary key remains the final guard.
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
        RAISE EXCEPTION 'pa_t0_track_without_lessons' USING ERRCODE = 'P0001';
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

    -- A completion is an event in the canonical order. Reconciliation events
    -- cover backdated assignment/scope changes, while activation establishes the
    -- first event at which an already completed track can enter the campaign.
    -- No current timestamp is used to reconstruct an historical population.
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

    -- resource_id points to the immutable source event. The scalar snapshot
    -- deliberately has no doctor list, completion payload or clinical data.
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

CREATE OR REPLACE FUNCTION public.evaluate_t0_after_campaign_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_assignment RECORD;
    v_campaign RECORD;
    v_sector RECORD;
    v_actor_id UUID;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_assignment := OLD;
    ELSE
        v_assignment := NEW;
    END IF;

    SELECT c.id, c.hospital_id, c.activated_by
    INTO v_campaign
    FROM public.mandatory_track_campaigns c
    WHERE c.id = v_assignment.campaign_id
      AND c.hospital_id = v_assignment.hospital_id
      AND c.status = 'active';
    IF NOT FOUND THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
    END IF;

    v_actor_id := v_campaign.activated_by;
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = v_actor_id
          AND p.hospital_id = v_campaign.hospital_id
          AND p.role IN ('manager', 'doctor')
          AND p.deleted_at IS NULL
    ) THEN
        v_actor_id := v_assignment.doctor_id;
    END IF;
    FOR v_sector IN
        SELECT DISTINCT s.id AS sector_id
        FROM public.hospital_sectors s
        WHERE s.hospital_id = v_assignment.hospital_id
          AND (
              EXISTS (
                  SELECT 1
                  FROM public.mandatory_campaign_sector_scopes css
                  WHERE css.campaign_id = v_campaign.id
                    AND css.hospital_id = v_campaign.hospital_id
                    AND css.sector_id = s.id
              )
              OR EXISTS (
                  SELECT 1
                  FROM public.mandatory_campaign_team_scopes cts
                  JOIN public.hospital_teams t ON t.id = cts.team_id
                  WHERE cts.campaign_id = v_campaign.id
                    AND cts.hospital_id = v_campaign.hospital_id
                    AND t.hospital_id = v_campaign.hospital_id
                    AND t.sector_id = s.id
              )
              OR EXISTS (
                  SELECT 1
                  FROM public.mandatory_campaign_assignments a
                  JOIN public.doctor_team_assignments dta
                    ON dta.hospital_id = a.hospital_id
                   AND dta.doctor_id = a.doctor_id
                   AND dta.ended_at IS NULL
                  JOIN public.hospital_teams t ON t.id = dta.team_id
                   AND t.hospital_id = a.hospital_id
                   AND t.sector_id = s.id
                   AND t.is_active
                   AND t.deleted_at IS NULL
                  WHERE a.campaign_id = v_campaign.id
                    AND a.hospital_id = v_campaign.hospital_id
                    AND a.exited_scope_at IS NULL
              )
          )
        ORDER BY s.id
    LOOP
        PERFORM public.evaluate_mandatory_campaign_sector_t0(
            v_campaign.hospital_id,
            v_campaign.id,
            v_sector.sector_id,
            v_actor_id
        );
    END LOOP;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.evaluate_t0_after_lesson_completion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_campaign RECORD;
    v_sector RECORD;
BEGIN
    FOR v_campaign IN
        SELECT DISTINCT c.id, c.hospital_id
        FROM public.mandatory_track_campaigns c
        JOIN public.lessons l ON l.track_id = c.track_id
        WHERE c.hospital_id = NEW.hospital_id
          AND c.status = 'active'
          AND l.id = NEW.lesson_id
          AND l.deleted_at IS NULL
        ORDER BY c.id
    LOOP
        FOR v_sector IN
            SELECT DISTINCT s.id AS sector_id
            FROM public.hospital_sectors s
            WHERE s.hospital_id = v_campaign.hospital_id
              AND (
                  EXISTS (
                      SELECT 1
                      FROM public.mandatory_campaign_sector_scopes css
                      WHERE css.campaign_id = v_campaign.id
                        AND css.hospital_id = v_campaign.hospital_id
                        AND css.sector_id = s.id
                  )
              OR EXISTS (
                  SELECT 1
                  FROM public.mandatory_campaign_team_scopes cts
                  JOIN public.hospital_teams t ON t.id = cts.team_id
                      WHERE cts.campaign_id = v_campaign.id
                        AND cts.hospital_id = v_campaign.hospital_id
                    AND t.hospital_id = v_campaign.hospital_id
                    AND t.sector_id = s.id
              )
              OR EXISTS (
                  SELECT 1
                  FROM public.mandatory_campaign_assignments a
                  JOIN public.doctor_team_assignments dta
                    ON dta.hospital_id = a.hospital_id
                   AND dta.doctor_id = a.doctor_id
                   AND dta.ended_at IS NULL
                  JOIN public.hospital_teams t ON t.id = dta.team_id
                   AND t.hospital_id = a.hospital_id
                   AND t.sector_id = s.id
                   AND t.is_active
                   AND t.deleted_at IS NULL
                  WHERE a.campaign_id = v_campaign.id
                    AND a.hospital_id = v_campaign.hospital_id
                    AND a.exited_scope_at IS NULL
              )
          )
            ORDER BY s.id
        LOOP
            PERFORM public.evaluate_mandatory_campaign_sector_t0(
                v_campaign.hospital_id,
                v_campaign.id,
                v_sector.sector_id,
                NEW.doctor_id
            );
        END LOOP;
    END LOOP;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mandatory_campaign_assignments_t0_evaluator
    ON public.mandatory_campaign_assignments;
CREATE CONSTRAINT TRIGGER mandatory_campaign_assignments_t0_evaluator
    AFTER INSERT OR UPDATE OR DELETE ON public.mandatory_campaign_assignments
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION public.evaluate_t0_after_campaign_assignment();

DROP TRIGGER IF EXISTS lesson_completions_t0_evaluator ON public.lesson_completions;
CREATE TRIGGER lesson_completions_t0_evaluator
    AFTER INSERT ON public.lesson_completions
    FOR EACH ROW
    EXECUTE FUNCTION public.evaluate_t0_after_lesson_completion();

DROP TRIGGER IF EXISTS mandatory_campaign_reconciliation_t0_evaluator
    ON public.mandatory_campaign_reconciliation_events;
CREATE CONSTRAINT TRIGGER mandatory_campaign_reconciliation_t0_evaluator
    AFTER INSERT ON public.mandatory_campaign_reconciliation_events
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION public.evaluate_t0_after_reconciliation_event();

ALTER TABLE public.pa_campaign_sector_t0 ENABLE ROW LEVEL SECURITY;

REVOKE EXECUTE ON FUNCTION public.evaluate_mandatory_campaign_sector_t0(
    UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evaluate_mandatory_campaign_sector_t0(
    UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT
) TO service_role;

REVOKE ALL ON FUNCTION public.get_mandatory_campaign_sector_t0_metrics(UUID, UUID, UUID)
    FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.evaluate_t0_after_campaign_assignment()
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.evaluate_t0_after_lesson_completion()
    FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.evaluate_t0_after_reconciliation_event()
    FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.evaluate_mandatory_campaign_sector_t0(
    UUID, UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT
)
IS 'Synchronously fixes the first temporal 70 percent T0 for a hospital, campaign and sector.';
