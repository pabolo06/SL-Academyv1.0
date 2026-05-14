-- 024: Fix RLS on all tables flagged by Supabase security linter
-- Root cause: several migrations created tables and policies but the
-- ENABLE ROW LEVEL SECURITY statements were not reflected in the live DB.
-- This migration is fully idempotent (DROP IF EXISTS + ENABLE is safe to re-run).

-- ── 1. Enable RLS on all flagged tables (idempotent) ──────────────────────────

ALTER TABLE public.schedules              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedule_slots         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_swap_requests    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospital_integrations  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.burnout_alerts         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinical_alerts        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_feedbacks       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.micro_learning_tasks   ENABLE ROW LEVEL SECURITY;

-- ── 2. schedules policies ─────────────────────────────────────────────────────
-- (source: 009_schedules.sql — recreated here because linter shows no policies)

DROP POLICY IF EXISTS "Users can view schedules from their hospital" ON public.schedules;
CREATE POLICY "Users can view schedules from their hospital"
  ON public.schedules FOR SELECT
  USING (hospital_id = public.user_hospital_id());

DROP POLICY IF EXISTS "Managers can create schedules" ON public.schedules;
CREATE POLICY "Managers can create schedules"
  ON public.schedules FOR INSERT
  WITH CHECK (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

DROP POLICY IF EXISTS "Managers can update schedules" ON public.schedules;
CREATE POLICY "Managers can update schedules"
  ON public.schedules FOR UPDATE
  USING (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  )
  WITH CHECK (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

DROP POLICY IF EXISTS "Managers can delete schedules" ON public.schedules;
CREATE POLICY "Managers can delete schedules"
  ON public.schedules FOR DELETE
  USING (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

-- ── 3. schedule_slots policies ────────────────────────────────────────────────
-- SELECT/INSERT/DELETE from 009; UPDATE "Managers can update slots" already
-- exists (confirmed by linter). All recreated idempotently.

DROP POLICY IF EXISTS "Users can view slots from their hospital's schedules" ON public.schedule_slots;
CREATE POLICY "Users can view slots from their hospital's schedules"
  ON public.schedule_slots FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.schedules s
      WHERE s.id = schedule_slots.schedule_id
        AND s.hospital_id = public.user_hospital_id()
    )
  );

DROP POLICY IF EXISTS "Managers can create slots" ON public.schedule_slots;
CREATE POLICY "Managers can create slots"
  ON public.schedule_slots FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.schedules s
      WHERE s.id = schedule_slots.schedule_id
        AND s.hospital_id = public.user_hospital_id()
        AND public.is_manager()
    )
  );

DROP POLICY IF EXISTS "Managers can delete slots" ON public.schedule_slots;
CREATE POLICY "Managers can delete slots"
  ON public.schedule_slots FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.schedules s
      WHERE s.id = schedule_slots.schedule_id
        AND s.hospital_id = public.user_hospital_id()
        AND public.is_manager()
    )
  );

DROP POLICY IF EXISTS "Managers can update slots" ON public.schedule_slots;
CREATE POLICY "Managers can update slots"
  ON public.schedule_slots FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.schedules s
      WHERE s.id = schedule_slots.schedule_id
        AND s.hospital_id = public.user_hospital_id()
        AND public.is_manager()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.schedules s
      WHERE s.id = schedule_slots.schedule_id
        AND s.hospital_id = public.user_hospital_id()
    )
  );

-- ── 4. shift_swap_requests policies ──────────────────────────────────────────
-- All four policies already confirmed by linter; recreated idempotently.

DROP POLICY IF EXISTS "Doctors see their own swap requests" ON public.shift_swap_requests;
CREATE POLICY "Doctors see their own swap requests"
  ON public.shift_swap_requests FOR SELECT
  USING (
    requester_id = auth.uid()
    OR target_id  = auth.uid()
    OR public.is_manager()
  );

DROP POLICY IF EXISTS "Doctors can create swap requests" ON public.shift_swap_requests;
CREATE POLICY "Doctors can create swap requests"
  ON public.shift_swap_requests FOR INSERT
  WITH CHECK (
    requester_id = auth.uid()
    AND hospital_id = public.user_hospital_id()
  );

DROP POLICY IF EXISTS "Managers can review swap requests" ON public.shift_swap_requests;
CREATE POLICY "Managers can review swap requests"
  ON public.shift_swap_requests FOR UPDATE
  USING (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

DROP POLICY IF EXISTS "Requester can cancel own pending requests" ON public.shift_swap_requests;
CREATE POLICY "Requester can cancel own pending requests"
  ON public.shift_swap_requests FOR UPDATE
  USING (
    requester_id = auth.uid()
    AND hospital_id = public.user_hospital_id()
    AND status IN ('PENDING_PEER'::shift_swap_status, 'PENDING_MANAGER'::shift_swap_status)
  )
  WITH CHECK (
    status = 'CANCELLED'::shift_swap_status
  );

DROP POLICY IF EXISTS "Requester can withdraw pending requests" ON public.shift_swap_requests;
CREATE POLICY "Requester can withdraw pending requests"
  ON public.shift_swap_requests FOR DELETE
  USING (
    requester_id = auth.uid()
    AND status IN ('PENDING_PEER'::shift_swap_status, 'PENDING_MANAGER'::shift_swap_status)
  );

-- ── 5. hospital_integrations policies ────────────────────────────────────────

DROP POLICY IF EXISTS "hospital_integrations_select" ON public.hospital_integrations;
CREATE POLICY "hospital_integrations_select"
  ON public.hospital_integrations FOR SELECT
  USING (hospital_id = public.user_hospital_id());

DROP POLICY IF EXISTS "hospital_integrations_insert" ON public.hospital_integrations;
CREATE POLICY "hospital_integrations_insert"
  ON public.hospital_integrations FOR INSERT
  WITH CHECK (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

DROP POLICY IF EXISTS "hospital_integrations_update" ON public.hospital_integrations;
CREATE POLICY "hospital_integrations_update"
  ON public.hospital_integrations FOR UPDATE
  USING (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

DROP POLICY IF EXISTS "hospital_integrations_delete" ON public.hospital_integrations;
CREATE POLICY "hospital_integrations_delete"
  ON public.hospital_integrations FOR DELETE
  USING (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

-- ── 6. audit_logs policies ────────────────────────────────────────────────────

DROP POLICY IF EXISTS "Managers can view hospital audit logs" ON public.audit_logs;
CREATE POLICY "Managers can view hospital audit logs"
  ON public.audit_logs FOR SELECT
  USING (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

DROP POLICY IF EXISTS "System can insert audit logs" ON public.audit_logs;
CREATE POLICY "System can insert audit logs"
  ON public.audit_logs FOR INSERT
  WITH CHECK (true);

-- ── 7. burnout_alerts policies ────────────────────────────────────────────────

DROP POLICY IF EXISTS "burnout_alerts_select" ON public.burnout_alerts;
CREATE POLICY "burnout_alerts_select"
  ON public.burnout_alerts FOR SELECT
  USING (hospital_id = public.user_hospital_id());

DROP POLICY IF EXISTS "burnout_alerts_update" ON public.burnout_alerts;
CREATE POLICY "burnout_alerts_update"
  ON public.burnout_alerts FOR UPDATE
  USING (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

-- ── 8. clinical_alerts policies ───────────────────────────────────────────────

DROP POLICY IF EXISTS "Hospital staff can read clinical alerts" ON public.clinical_alerts;
CREATE POLICY "Hospital staff can read clinical alerts"
  ON public.clinical_alerts FOR SELECT
  USING (hospital_id = public.user_hospital_id());

DROP POLICY IF EXISTS "Managers can update clinical alerts" ON public.clinical_alerts;
CREATE POLICY "Managers can update clinical alerts"
  ON public.clinical_alerts FOR UPDATE
  USING (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

DROP POLICY IF EXISTS "Managers can delete clinical alerts" ON public.clinical_alerts;
CREATE POLICY "Managers can delete clinical alerts"
  ON public.clinical_alerts FOR DELETE
  USING (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

-- ── 9. lesson_feedbacks policies ─────────────────────────────────────────────

DROP POLICY IF EXISTS "lesson_feedbacks_insert_own" ON public.lesson_feedbacks;
CREATE POLICY "lesson_feedbacks_insert_own"
  ON public.lesson_feedbacks FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "lesson_feedbacks_select_own" ON public.lesson_feedbacks;
CREATE POLICY "lesson_feedbacks_select_own"
  ON public.lesson_feedbacks FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "lesson_feedbacks_select_managers" ON public.lesson_feedbacks;
CREATE POLICY "lesson_feedbacks_select_managers"
  ON public.lesson_feedbacks FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'manager' AND deleted_at IS NULL
    )
  );

-- ── 10. micro_learning_tasks policies ────────────────────────────────────────

DROP POLICY IF EXISTS "micro_learning_tasks_select" ON public.micro_learning_tasks;
CREATE POLICY "micro_learning_tasks_select"
  ON public.micro_learning_tasks FOR SELECT
  USING (hospital_id = public.user_hospital_id());

DROP POLICY IF EXISTS "micro_learning_tasks_insert" ON public.micro_learning_tasks;
CREATE POLICY "micro_learning_tasks_insert"
  ON public.micro_learning_tasks FOR INSERT
  WITH CHECK (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

DROP POLICY IF EXISTS "micro_learning_tasks_update" ON public.micro_learning_tasks;
CREATE POLICY "micro_learning_tasks_update"
  ON public.micro_learning_tasks FOR UPDATE
  USING (hospital_id = public.user_hospital_id());
