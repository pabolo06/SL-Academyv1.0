-- Actionable security fixes from the triaged SPEC.

-- ── Atomic shift-swap rejection ──────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.reject_shift_swap_atomic(
    p_request_id  UUID,
    p_manager_id  UUID,
    p_hospital_id UUID,
    p_reason      TEXT
)
RETURNS SETOF public.shift_swap_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_swap public.shift_swap_requests;
BEGIN
    SELECT *
    INTO v_swap
    FROM public.shift_swap_requests
    WHERE id = p_request_id
      AND hospital_id = p_hospital_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'swap_not_found' USING ERRCODE = 'P0001';
    END IF;

    IF v_swap.status <> 'PENDING_MANAGER'::public.shift_swap_status THEN
        RAISE EXCEPTION 'swap_not_pending: current status is %', v_swap.status
            USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.shift_swap_requests
    SET
        status = 'REJECTED'::public.shift_swap_status,
        reviewed_by = p_manager_id,
        reviewed_at = now(),
        reason = p_reason
    WHERE id = p_request_id
    RETURNING * INTO v_swap;

    RETURN NEXT v_swap;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reject_shift_swap_atomic(UUID, UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reject_shift_swap_atomic(UUID, UUID, UUID, TEXT) TO service_role;


-- ── RLS isolation tightening ─────────────────────────────────────────────────

DROP POLICY IF EXISTS "Doctors see their own swap requests" ON public.shift_swap_requests;
CREATE POLICY "Doctors see their own swap requests"
ON public.shift_swap_requests
FOR SELECT
TO authenticated
USING (
    requester_id = (SELECT auth.uid())
    OR target_id = (SELECT auth.uid())
    OR (
        (SELECT public.is_manager())
        AND hospital_id = (SELECT public.user_hospital_id())
    )
);

DROP POLICY IF EXISTS "Requester can withdraw pending requests" ON public.shift_swap_requests;
CREATE POLICY "Requester can withdraw pending requests"
ON public.shift_swap_requests
FOR DELETE
TO authenticated
USING (
    requester_id = (SELECT auth.uid())
    AND hospital_id = (SELECT public.user_hospital_id())
    AND status IN (
        'PENDING_PEER'::public.shift_swap_status,
        'PENDING_MANAGER'::public.shift_swap_status
    )
);

DROP POLICY IF EXISTS "lesson_feedbacks_select" ON public.lesson_feedbacks;
DROP POLICY IF EXISTS "lesson_feedbacks_select_own" ON public.lesson_feedbacks;
DROP POLICY IF EXISTS "lesson_feedbacks_select_managers" ON public.lesson_feedbacks;
CREATE POLICY "lesson_feedbacks_select"
ON public.lesson_feedbacks
FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    OR (
        (SELECT public.is_manager())
        AND EXISTS (
            SELECT 1
            FROM public.lessons l
            JOIN public.tracks t ON t.id = l.track_id
            WHERE l.id = lesson_feedbacks.lesson_id
              AND t.hospital_id = (SELECT public.user_hospital_id())
              AND t.deleted_at IS NULL
        )
    )
);

DROP POLICY IF EXISTS "lesson_feedbacks_insert_own" ON public.lesson_feedbacks;
CREATE POLICY "lesson_feedbacks_insert_own"
ON public.lesson_feedbacks
FOR INSERT
TO authenticated
WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
        SELECT 1
        FROM public.lessons l
        JOIN public.tracks t ON t.id = l.track_id
        WHERE l.id = lesson_feedbacks.lesson_id
          AND t.hospital_id = (SELECT public.user_hospital_id())
          AND t.deleted_at IS NULL
    )
);

DROP POLICY IF EXISTS "micro_learning_tasks_select" ON public.micro_learning_tasks;
CREATE POLICY "micro_learning_tasks_select"
ON public.micro_learning_tasks
FOR SELECT
TO authenticated
USING (
    doctor_id = (SELECT auth.uid())
    OR (
        (SELECT public.is_manager())
        AND hospital_id = (SELECT public.user_hospital_id())
    )
);

DROP POLICY IF EXISTS "micro_learning_tasks_update" ON public.micro_learning_tasks;
CREATE POLICY "micro_learning_tasks_update"
ON public.micro_learning_tasks
FOR UPDATE
TO authenticated
USING (
    doctor_id = (SELECT auth.uid())
    OR (
        (SELECT public.is_manager())
        AND hospital_id = (SELECT public.user_hospital_id())
    )
)
WITH CHECK (
    doctor_id = (SELECT auth.uid())
    OR (
        (SELECT public.is_manager())
        AND hospital_id = (SELECT public.user_hospital_id())
    )
);

DROP POLICY IF EXISTS "burnout_alerts_select" ON public.burnout_alerts;
CREATE POLICY "burnout_alerts_select"
ON public.burnout_alerts
FOR SELECT
TO authenticated
USING (
    doctor_id = (SELECT auth.uid())
    OR (
        (SELECT public.is_manager())
        AND hospital_id = (SELECT public.user_hospital_id())
    )
);


-- ── Prevent manager-to-manager role tampering ────────────────────────────────

CREATE OR REPLACE FUNCTION public.prevent_manager_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF OLD.role = 'manager'::public.user_role
       AND NEW.role IS DISTINCT FROM OLD.role
       AND (SELECT auth.uid()) IS DISTINCT FROM OLD.id
       AND EXISTS (
           SELECT 1
           FROM public.profiles p
           WHERE p.id = (SELECT auth.uid())
             AND p.role = 'manager'::public.user_role
             AND p.deleted_at IS NULL
       ) THEN
        RAISE EXCEPTION 'Managers cannot alter role of other managers'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_manager_role_change_trigger ON public.profiles;
CREATE TRIGGER prevent_manager_role_change_trigger
BEFORE UPDATE OF role ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.prevent_manager_role_change();
