-- 027: Fix RLS performance warnings
-- auth_rls_initplan: wrap auth.uid() / helper functions in (select ...) so
--   they are evaluated once per query (init plan) instead of once per row.
-- multiple_permissive_policies: merge dual SELECT/UPDATE policies into one
--   so Postgres evaluates a single condition set instead of two.

-- ═══════════════════════════════════════════════════════════════════════════════
-- profiles — merge dual UPDATE policies + fix initplan
-- ═══════════════════════════════════════════════════════════════════════════════

DROP POLICY IF EXISTS "profiles_update_own_policy"     ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_manager_policy" ON public.profiles;

-- Single UPDATE policy: user can update their own row OR manager can update
-- any profile within their hospital.
CREATE POLICY "profiles_update"
  ON public.profiles FOR UPDATE
  USING (
    id = (SELECT auth.uid())
    OR (
      hospital_id = (SELECT public.user_hospital_id())
      AND (SELECT public.is_manager())
    )
  )
  WITH CHECK (
    id = (SELECT auth.uid())
    OR (
      hospital_id = (SELECT public.user_hospital_id())
      AND (SELECT public.is_manager())
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════════
-- test_attempts — merge dual SELECT policies + fix initplan on INSERT
-- ═══════════════════════════════════════════════════════════════════════════════

DROP POLICY IF EXISTS "test_attempts_select_policy"         ON public.test_attempts;
DROP POLICY IF EXISTS "test_attempts_select_manager_policy" ON public.test_attempts;
DROP POLICY IF EXISTS "test_attempts_insert_policy"         ON public.test_attempts;

-- Single SELECT: user sees own attempts OR manager sees all attempts in hospital.
CREATE POLICY "test_attempts_select"
  ON public.test_attempts FOR SELECT
  USING (
    profile_id = (SELECT auth.uid())
    OR (
      (SELECT public.is_manager())
      AND EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = test_attempts.profile_id
          AND p.hospital_id = (SELECT public.user_hospital_id())
      )
    )
  );

CREATE POLICY "test_attempts_insert"
  ON public.test_attempts FOR INSERT
  WITH CHECK (
    profile_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.lessons l
      JOIN public.tracks t ON l.track_id = t.id
      WHERE l.id = test_attempts.lesson_id
        AND t.hospital_id = (SELECT public.user_hospital_id())
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════════
-- doubts — fix initplan (no merge needed, separate SELECT/INSERT)
-- ═══════════════════════════════════════════════════════════════════════════════

DROP POLICY IF EXISTS "doubts_select_policy" ON public.doubts;
DROP POLICY IF EXISTS "doubts_insert_policy" ON public.doubts;

CREATE POLICY "doubts_select_policy"
  ON public.doubts FOR SELECT
  USING (
    deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.lessons l
      JOIN public.tracks t ON l.track_id = t.id
      WHERE l.id = doubts.lesson_id
        AND t.hospital_id = (SELECT public.user_hospital_id())
    )
    AND (
      ((SELECT public.user_role()) = 'doctor' AND profile_id = (SELECT auth.uid()))
      OR (SELECT public.is_manager())
    )
  );

CREATE POLICY "doubts_insert_policy"
  ON public.doubts FOR INSERT
  WITH CHECK (
    profile_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.lessons l
      JOIN public.tracks t ON l.track_id = t.id
      WHERE l.id = doubts.lesson_id
        AND t.hospital_id = (SELECT public.user_hospital_id())
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════════
-- shift_swap_requests — merge dual UPDATE policies + fix initplan on all policies
-- ═══════════════════════════════════════════════════════════════════════════════

DROP POLICY IF EXISTS "Doctors see their own swap requests"      ON public.shift_swap_requests;
DROP POLICY IF EXISTS "Doctors can create swap requests"         ON public.shift_swap_requests;
DROP POLICY IF EXISTS "Managers can review swap requests"        ON public.shift_swap_requests;
DROP POLICY IF EXISTS "Requester can cancel own pending requests" ON public.shift_swap_requests;
DROP POLICY IF EXISTS "Requester can withdraw pending requests"  ON public.shift_swap_requests;

CREATE POLICY "Doctors see their own swap requests"
  ON public.shift_swap_requests FOR SELECT
  USING (
    requester_id = (SELECT auth.uid())
    OR target_id  = (SELECT auth.uid())
    OR (SELECT public.is_manager())
  );

CREATE POLICY "Doctors can create swap requests"
  ON public.shift_swap_requests FOR INSERT
  WITH CHECK (
    requester_id = (SELECT auth.uid())
    AND hospital_id = (SELECT public.user_hospital_id())
  );

-- Single UPDATE policy: manager OR requester-cancelling — semantics preserved.
-- USING: visible if manager OR pending request owned by user.
-- WITH CHECK: manager can write anything; requester can only write CANCELLED.
CREATE POLICY "shift_swap_requests_update"
  ON public.shift_swap_requests FOR UPDATE
  USING (
    (hospital_id = (SELECT public.user_hospital_id()) AND (SELECT public.is_manager()))
    OR (
      requester_id = (SELECT auth.uid())
      AND hospital_id = (SELECT public.user_hospital_id())
      AND status IN ('PENDING_PEER'::shift_swap_status, 'PENDING_MANAGER'::shift_swap_status)
    )
  )
  WITH CHECK (
    (hospital_id = (SELECT public.user_hospital_id()) AND (SELECT public.is_manager()))
    OR (
      requester_id = (SELECT auth.uid())
      AND status = 'CANCELLED'::shift_swap_status
    )
  );

CREATE POLICY "Requester can withdraw pending requests"
  ON public.shift_swap_requests FOR DELETE
  USING (
    requester_id = (SELECT auth.uid())
    AND status IN ('PENDING_PEER'::shift_swap_status, 'PENDING_MANAGER'::shift_swap_status)
  );

-- ═══════════════════════════════════════════════════════════════════════════════
-- lesson_feedbacks — merge dual SELECT policies + fix initplan on INSERT
-- ═══════════════════════════════════════════════════════════════════════════════

DROP POLICY IF EXISTS "lesson_feedbacks_insert_own"       ON public.lesson_feedbacks;
DROP POLICY IF EXISTS "lesson_feedbacks_select_own"       ON public.lesson_feedbacks;
DROP POLICY IF EXISTS "lesson_feedbacks_select_managers"  ON public.lesson_feedbacks;

CREATE POLICY "lesson_feedbacks_insert_own"
  ON public.lesson_feedbacks FOR INSERT
  TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

-- Single SELECT: user sees own feedback OR manager sees all feedbacks.
CREATE POLICY "lesson_feedbacks_select"
  ON public.lesson_feedbacks FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = (SELECT auth.uid())
        AND role = 'manager'
        AND deleted_at IS NULL
    )
  );
