-- Atomic, tenant-safe bulk creation for the manager monthly schedule editor.

CREATE OR REPLACE FUNCTION public.bulk_create_schedule_slots_atomic(
    p_hospital_id UUID,
    p_actor_id UUID,
    p_slots JSONB,
    p_skip_published BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_created JSONB := '[]'::JSONB;
    v_published_weeks JSONB := '[]'::JSONB;
    v_input_count INTEGER;
    v_invalid_doctor BOOLEAN := FALSE;
    v_invalid_team BOOLEAN := FALSE;
    v_invalid_shift BOOLEAN := FALSE;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = p_actor_id
          AND p.hospital_id = p_hospital_id
          AND p.role = 'manager'::public.user_role
          AND p.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'schedule_bulk_manager_required' USING ERRCODE = '42501';
    END IF;

    IF p_slots IS NULL OR jsonb_typeof(p_slots) <> 'array' THEN
        RAISE EXCEPTION 'schedule_bulk_slots_must_be_array' USING ERRCODE = '22023';
    END IF;

    v_input_count := jsonb_array_length(p_slots);
    IF v_input_count < 1 OR v_input_count > 400 THEN
        RAISE EXCEPTION 'schedule_bulk_slot_count_out_of_range' USING ERRCODE = '22023';
    END IF;

    WITH parsed AS (
        SELECT
            (item->>'doctor_id')::UUID AS doctor_id,
            (item->>'team_id')::UUID AS team_id,
            (item->>'slot_date')::DATE AS slot_date,
            item->>'shift_type' AS shift,
            item->>'notes' AS notes
        FROM jsonb_array_elements(p_slots) AS item
    ), target_weeks AS (
        SELECT DISTINCT
            slot_date - ((EXTRACT(ISODOW FROM slot_date)::INTEGER - 1)) AS week_start
        FROM parsed
    )
    INSERT INTO public.schedules (hospital_id, week_start, created_by)
    SELECT p_hospital_id, target_weeks.week_start, p_actor_id
    FROM target_weeks
    ON CONFLICT (hospital_id, week_start) DO NOTHING;

    PERFORM s.id
    FROM public.schedules s
    JOIN (
        SELECT DISTINCT
            (item->>'slot_date')::DATE
                - ((EXTRACT(ISODOW FROM (item->>'slot_date')::DATE)::INTEGER - 1))
                AS week_start
        FROM jsonb_array_elements(p_slots) AS item
    ) target_weeks
      ON target_weeks.week_start = s.week_start
    WHERE s.hospital_id = p_hospital_id
    ORDER BY s.week_start
    FOR UPDATE OF s;

    WITH parsed AS (
        SELECT
            (item->>'doctor_id')::UUID AS doctor_id,
            (item->>'team_id')::UUID AS team_id,
            item->>'shift_type' AS shift,
            (item->>'slot_date')::DATE
                - ((EXTRACT(ISODOW FROM (item->>'slot_date')::DATE)::INTEGER - 1))
                AS week_start
        FROM jsonb_array_elements(p_slots) AS item
    ), eligible AS (
        SELECT parsed.*
        FROM parsed
        JOIN public.schedules s
          ON s.hospital_id = p_hospital_id
         AND s.week_start = parsed.week_start
        WHERE NOT p_skip_published OR s.status <> 'published'
    )
    SELECT
        COALESCE(bool_or(p.id IS NULL), FALSE),
        COALESCE(bool_or(ht.id IS NULL), FALSE),
        COALESCE(bool_or(hs.id IS NULL), FALSE)
    INTO v_invalid_doctor, v_invalid_team, v_invalid_shift
    FROM eligible e
    LEFT JOIN public.profiles p
      ON p.id = e.doctor_id
     AND p.hospital_id = p_hospital_id
     AND p.role = 'doctor'::public.user_role
     AND p.deleted_at IS NULL
    LEFT JOIN public.hospital_teams ht
      ON ht.id = e.team_id
     AND ht.hospital_id = p_hospital_id
     AND ht.is_active = TRUE
     AND ht.deleted_at IS NULL
    LEFT JOIN public.hospital_shifts hs
      ON hs.key = e.shift
     AND hs.hospital_id = p_hospital_id
     AND hs.is_active = TRUE
     AND hs.deleted_at IS NULL;

    IF v_invalid_doctor THEN
        RAISE EXCEPTION 'schedule_bulk_invalid_doctor' USING ERRCODE = '23514';
    END IF;
    IF v_invalid_team THEN
        RAISE EXCEPTION 'schedule_bulk_invalid_team' USING ERRCODE = '23514';
    END IF;
    IF v_invalid_shift THEN
        RAISE EXCEPTION 'schedule_bulk_invalid_shift' USING ERRCODE = '23514';
    END IF;

    WITH parsed AS (
        SELECT
            (item->>'doctor_id')::UUID AS doctor_id,
            (item->>'team_id')::UUID AS team_id,
            (item->>'slot_date')::DATE AS slot_date,
            item->>'shift_type' AS shift,
            item->>'notes' AS notes,
            (item->>'slot_date')::DATE
                - ((EXTRACT(ISODOW FROM (item->>'slot_date')::DATE)::INTEGER - 1))
                AS week_start
        FROM jsonb_array_elements(p_slots) AS item
    ), inserted AS (
        INSERT INTO public.schedule_slots (
            schedule_id,
            hospital_id,
            doctor_id,
            team_id,
            slot_date,
            shift,
            notes
        )
        SELECT
            s.id,
            p_hospital_id,
            parsed.doctor_id,
            parsed.team_id,
            parsed.slot_date,
            parsed.shift,
            parsed.notes
        FROM parsed
        JOIN public.schedules s
          ON s.hospital_id = p_hospital_id
         AND s.week_start = parsed.week_start
        WHERE NOT p_skip_published OR s.status <> 'published'
        ON CONFLICT (schedule_id, doctor_id, slot_date, shift) DO NOTHING
        RETURNING *
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(inserted)), '[]'::JSONB)
    INTO v_created
    FROM inserted;

    IF p_skip_published THEN
        WITH parsed_weeks AS (
            SELECT DISTINCT
                (item->>'slot_date')::DATE
                    - ((EXTRACT(ISODOW FROM (item->>'slot_date')::DATE)::INTEGER - 1))
                    AS week_start
            FROM jsonb_array_elements(p_slots) AS item
        )
        SELECT COALESCE(jsonb_agg(week_start ORDER BY week_start), '[]'::JSONB)
        INTO v_published_weeks
        FROM (
            SELECT DISTINCT s.week_start
            FROM parsed_weeks pw
            JOIN public.schedules s
              ON s.hospital_id = p_hospital_id
             AND s.week_start = pw.week_start
            WHERE s.status = 'published'
        ) published;
    END IF;

    RETURN jsonb_build_object(
        'created', v_created,
        'skipped', v_input_count - jsonb_array_length(v_created),
        'skipped_published_weeks', v_published_weeks
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.bulk_create_schedule_slots_atomic(UUID, UUID, JSONB, BOOLEAN)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bulk_create_schedule_slots_atomic(UUID, UUID, JSONB, BOOLEAN)
    TO service_role;

COMMENT ON FUNCTION public.bulk_create_schedule_slots_atomic(UUID, UUID, JSONB, BOOLEAN) IS
    'Atomically creates weekly schedules and idempotent slots for one authenticated manager hospital.';
