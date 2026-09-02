CREATE INDEX IF NOT EXISTS schedule_slots_hospital_date_schedule_idx
    ON public.schedule_slots (hospital_id, slot_date, schedule_id);
