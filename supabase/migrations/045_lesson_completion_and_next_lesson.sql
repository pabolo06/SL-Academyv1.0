-- Atomic lesson completion and deterministic next mandatory lesson selection.
-- Direct authenticated writes remain revoked; only the trusted backend RPC may
-- append lesson_completions.

CREATE OR REPLACE FUNCTION public.complete_lesson_atomic(
    p_hospital_id UUID,
    p_doctor_id UUID,
    p_lesson_id UUID,
    p_completion_method TEXT,
    p_test_attempt_id UUID,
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
    v_reservation_id UUID;
    v_idempotency_response JSONB;
    v_lesson_completions public.lesson_completions;
    v_lesson_hospital_id UUID;
    v_required_score NUMERIC;
    v_doctor_hospital_id UUID;
    v_doctor_role public.user_role;
    v_has_post_test BOOLEAN;
    v_attempt_profile_id UUID;
    v_attempt_lesson_id UUID;
    v_attempt_type public.question_type;
    v_attempt_score NUMERIC;
    v_attempt_completed_at TIMESTAMPTZ;
    v_inserted BOOLEAN;
    v_response JSONB;
BEGIN
    IF p_idempotency_key IS NULL OR btrim(p_idempotency_key) = '' THEN
        RAISE EXCEPTION 'lesson_completion_idempotency_key_required' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.idempotency_logs (idempotency_key, endpoint, response)
    VALUES (p_idempotency_key, p_endpoint, NULL)
    ON CONFLICT (idempotency_key, endpoint) DO NOTHING
    RETURNING id INTO v_reservation_id;

    IF v_reservation_id IS NULL THEN
        SELECT response
        INTO v_idempotency_response
        FROM public.idempotency_logs
        WHERE idempotency_key = p_idempotency_key
          AND endpoint = p_endpoint
        FOR UPDATE;
        IF v_idempotency_response IS NULL THEN
            RAISE EXCEPTION 'lesson_completion_idempotency_in_progress' USING ERRCODE = 'P0002';
        END IF;
        RETURN jsonb_build_object('replayed', true, 'response', v_idempotency_response);
    END IF;

    IF p_completion_method NOT IN ('post_test', 'lesson_marker') THEN
        RAISE EXCEPTION 'lesson_completion_source_invalid' USING ERRCODE = 'P0001';
    END IF;

    SELECT p.hospital_id, p.role
    INTO v_doctor_hospital_id, v_doctor_role
    FROM public.profiles p
    WHERE p.id = p_doctor_id
      AND p.deleted_at IS NULL;

    SELECT t.hospital_id, t.required_score
    INTO v_lesson_hospital_id, v_required_score
    FROM public.lessons l
    JOIN public.tracks t ON t.id = l.track_id
    WHERE l.id = p_lesson_id
      AND l.deleted_at IS NULL
      AND t.deleted_at IS NULL;

    IF v_doctor_hospital_id IS NULL
       OR v_doctor_hospital_id <> p_hospital_id
       OR v_doctor_role <> 'doctor'
       OR v_lesson_hospital_id IS NULL
       OR v_lesson_hospital_id <> p_hospital_id THEN
        RAISE EXCEPTION 'lesson_completion_not_found' USING ERRCODE = 'P0004';
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.questions q
        WHERE q.lesson_id = p_lesson_id
          AND q.type = 'post'
          AND q.deleted_at IS NULL
    )
    INTO v_has_post_test;

    IF p_completion_method = 'lesson_marker' AND v_has_post_test THEN
        RAISE EXCEPTION 'lesson_marker_requires_lesson_without_post_test' USING ERRCODE = 'P0001';
    END IF;

    IF p_completion_method = 'post_test' THEN
        IF p_test_attempt_id IS NULL THEN
            RAISE EXCEPTION 'lesson_completion_post_test_not_approved' USING ERRCODE = 'P0001';
        END IF;

        SELECT ta.profile_id, ta.lesson_id, ta.type, ta.score, ta.completed_at
        INTO v_attempt_profile_id, v_attempt_lesson_id, v_attempt_type,
             v_attempt_score, v_attempt_completed_at
        FROM public.test_attempts ta
        WHERE ta.id = p_test_attempt_id;

        IF v_attempt_profile_id IS NULL
           OR v_attempt_profile_id <> p_doctor_id
           OR v_attempt_lesson_id <> p_lesson_id
           OR v_attempt_type <> 'post'
           OR v_attempt_completed_at IS NULL
           OR v_required_score IS NULL
           OR v_attempt_score < v_required_score THEN
            RAISE EXCEPTION 'lesson_completion_post_test_not_approved' USING ERRCODE = 'P0001';
        END IF;
    ELSIF p_test_attempt_id IS NOT NULL THEN
        RAISE EXCEPTION 'lesson_completion_source_invalid' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.lesson_completions (
        hospital_id,
        doctor_id,
        lesson_id,
        completion_method,
        test_attempt_id,
        completed_at
    )
    VALUES (
        p_hospital_id,
        p_doctor_id,
        p_lesson_id,
        p_completion_method,
        p_test_attempt_id,
        clock_timestamp()
    )
    ON CONFLICT (doctor_id, lesson_id) DO NOTHING
    RETURNING * INTO v_lesson_completions;
    v_inserted := FOUND;

    IF NOT v_inserted THEN
        SELECT *
        INTO v_lesson_completions
        FROM public.lesson_completions
        WHERE doctor_id = p_doctor_id
          AND lesson_id = p_lesson_id;
    END IF;

    v_response := to_jsonb(v_lesson_completions);
    IF v_inserted THEN
        PERFORM public.append_mandatory_campaign_audit(
            p_audit_event_type,
            p_doctor_id,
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
    END IF;

    UPDATE public.idempotency_logs
    SET response = v_response
    WHERE idempotency_key = p_idempotency_key
      AND endpoint = p_endpoint;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'lesson_completion_idempotency_response_store_failed' USING ERRCODE = 'P0001';
    END IF;

    RETURN jsonb_build_object('replayed', false, 'response', v_response);
END;
$$;


CREATE OR REPLACE FUNCTION public.get_mandatory_campaign_next_lesson(
    p_hospital_id UUID,
    p_doctor_id UUID
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    WITH pending_lessons AS (
        SELECT
            c.id AS campaign_id,
            c.activated_at,
            a.applicable_due_date,
            l.id AS lesson_id,
            l.track_id,
            l.title AS lesson_title,
            l.description AS lesson_description,
            l.video_url,
            l.duration_seconds,
            l.position,
            CASE
                WHEN EXISTS (
                    SELECT 1
                    FROM public.questions q
                    WHERE q.lesson_id = l.id
                      AND q.type = 'post'
                      AND q.deleted_at IS NULL
                ) THEN 'post_test'
                ELSE 'lesson_marker'
            END AS completion_method,
            t.id AS track_id_value,
            t.title AS track_title,
            ROW_NUMBER() OVER (
                PARTITION BY c.id
                ORDER BY l.position ASC NULLS LAST, l.id ASC
            ) AS lesson_rank
        FROM public.mandatory_track_campaigns c
        JOIN public.mandatory_campaign_assignments a
          ON a.campaign_id = c.id
         AND a.hospital_id = p_hospital_id
         AND a.doctor_id = p_doctor_id
         AND a.exited_scope_at IS NULL
        JOIN public.tracks t
          ON t.id = c.track_id
         AND t.hospital_id = p_hospital_id
         AND t.deleted_at IS NULL
        JOIN public.lessons l
          ON l.track_id = t.id
         AND l.deleted_at IS NULL
        JOIN public.profiles p
          ON p.id = p_doctor_id
         AND p.hospital_id = p_hospital_id
         AND p.role = 'doctor'
         AND p.deleted_at IS NULL
        WHERE c.hospital_id = p_hospital_id
          AND c.status = 'active'
          AND NOT EXISTS (
              SELECT 1
              FROM public.lesson_completions lc
              WHERE lc.hospital_id = p_hospital_id
                AND lc.doctor_id = p_doctor_id
                AND lc.lesson_id = l.id
          )
    ), first_pending_lesson AS (
        SELECT *
        FROM pending_lessons
        WHERE lesson_rank = 1
    )
    SELECT jsonb_build_object(
        'lesson', jsonb_build_object(
            'id', lesson_id,
            'track_id', track_id,
            'title', lesson_title,
            'description', lesson_description,
            'video_url', video_url,
            'duration_seconds', duration_seconds,
            'position', position
        ),
        'track', jsonb_build_object(
            'id', track_id_value,
            'title', track_title
        ),
        'campaign_id', campaign_id,
        'applicable_due_date', applicable_due_date,
        'activated_at', activated_at,
        'is_overdue', applicable_due_date < CURRENT_DATE,
        'completion_method', completion_method,
        'start_url', '/lessons/' || lesson_id::TEXT
    )
    FROM first_pending_lesson
    ORDER BY applicable_due_date ASC, activated_at ASC, campaign_id ASC, lesson_id ASC
    LIMIT 1;
$$;


REVOKE EXECUTE ON FUNCTION public.complete_lesson_atomic(
    UUID, UUID, UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB,
    TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_lesson_atomic(
    UUID, UUID, UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, UUID, JSONB, JSONB,
    TEXT, TEXT, TEXT, TEXT
) TO service_role;

REVOKE EXECUTE ON FUNCTION public.get_mandatory_campaign_next_lesson(UUID, UUID)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_mandatory_campaign_next_lesson(UUID, UUID)
    TO service_role;
