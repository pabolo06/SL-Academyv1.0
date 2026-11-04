-- OSLO-29: draft weeks are the manager's work in progress. Until now both
-- SELECT policies only checked the hospital, so any authenticated user of the
-- hospital could read draft schedules and their slots. Doctors now see a week
-- only after it is published; managers keep reading every week of their own
-- hospital. Write policies are unchanged (they already require a manager).
--
-- The helpers live in the private schema since migration 047.

DROP POLICY IF EXISTS "Users can view schedules from their hospital" ON public.schedules;
CREATE POLICY "Users can view schedules from their hospital"
  ON public.schedules FOR SELECT
  USING (
    hospital_id = private.user_hospital_id()
    AND (status = 'published' OR private.is_manager())
  );

DROP POLICY IF EXISTS "Users can view slots from their hospital's schedules" ON public.schedule_slots;
CREATE POLICY "Users can view slots from their hospital's schedules"
  ON public.schedule_slots FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.schedules s
      WHERE s.id = schedule_slots.schedule_id
        AND s.hospital_id = private.user_hospital_id()
        AND (s.status = 'published' OR private.is_manager())
    )
  );
