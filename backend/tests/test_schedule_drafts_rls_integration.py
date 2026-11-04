"""Real local Postgres/RLS coverage for draft schedules (OSLO-29, migration 073).

Run with RLS_INTEGRATION_DOCKER_CONTAINER=supabase_db_Oslo (the on-call
variable ON_CALL_IMPORT_INTEGRATION_DOCKER_CONTAINER also works). Everything
runs inside one transaction that is rolled back; it never connects to the
production project.
"""

import os
import subprocess

import pytest


CONTAINER = os.getenv("RLS_INTEGRATION_DOCKER_CONTAINER") or os.getenv(
    "ON_CALL_IMPORT_INTEGRATION_DOCKER_CONTAINER"
)


@pytest.mark.skipif(not CONTAINER, reason="local Supabase container not configured")
def test_doctors_read_only_published_weeks_and_managers_read_drafts() -> None:
    sql = """
    BEGIN;
    INSERT INTO public.hospitals (id, name) VALUES
      ('11000000-0000-0000-0000-000000000001', 'OSLO-29 A'),
      ('11000000-0000-0000-0000-000000000002', 'OSLO-29 B');
    INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
      ('21000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'manager-a@oslo29.local'),
      ('21000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'doctor-a@oslo29.local'),
      ('21000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'doctor-b@oslo29.local');
    INSERT INTO public.profiles (id, hospital_id, full_name, role) VALUES
      ('21000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001',
       'Manager A', 'manager'),
      ('21000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000001',
       'Doctor A', 'doctor'),
      ('21000000-0000-0000-0000-000000000003', '11000000-0000-0000-0000-000000000002',
       'Doctor B', 'doctor')
    ON CONFLICT (id) DO UPDATE SET hospital_id = EXCLUDED.hospital_id,
      full_name = EXCLUDED.full_name, role = EXCLUDED.role;
    INSERT INTO public.schedules (id, hospital_id, week_start, status) VALUES
      ('31000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001',
       '2031-03-03', 'draft'),
      ('31000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000001',
       '2031-03-10', 'published'),
      ('31000000-0000-0000-0000-000000000003', '11000000-0000-0000-0000-000000000002',
       '2031-03-10', 'published');
    -- Doctor A is on both of hospital A's weeks: owning the draft slot must not
    -- reveal it before the manager publishes.
    INSERT INTO public.schedule_slots
      (id, schedule_id, hospital_id, doctor_id, slot_date, shift) VALUES
      ('41000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000001',
       '11000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000002',
       '2031-03-04', 'morning'),
      ('41000000-0000-0000-0000-000000000002', '31000000-0000-0000-0000-000000000002',
       '11000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000002',
       '2031-03-11', 'morning'),
      ('41000000-0000-0000-0000-000000000003', '31000000-0000-0000-0000-000000000003',
       '11000000-0000-0000-0000-000000000002', '21000000-0000-0000-0000-000000000003',
       '2031-03-11', 'night');
    SET LOCAL ROLE authenticated;

    -- Doctor A: only the published week of their own hospital.
    SELECT set_config('request.jwt.claim.sub', '21000000-0000-0000-0000-000000000002', true);
    DO $$ BEGIN
      IF (SELECT count(*) FROM public.schedules
          WHERE id::text LIKE '31000000-%') <> 1 THEN
        RAISE EXCEPTION 'doctor A schedules visible: expected only the published week';
      END IF;
      IF EXISTS (SELECT 1 FROM public.schedules
                 WHERE id = '31000000-0000-0000-0000-000000000001') THEN
        RAISE EXCEPTION 'doctor A can read the draft schedule';
      END IF;
      IF EXISTS (SELECT 1 FROM public.schedule_slots
                 WHERE id = '41000000-0000-0000-0000-000000000001') THEN
        RAISE EXCEPTION 'doctor A can read their own slot in a draft week';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.schedule_slots
                     WHERE id = '41000000-0000-0000-0000-000000000002') THEN
        RAISE EXCEPTION 'doctor A lost their published slot';
      END IF;
      IF EXISTS (SELECT 1 FROM public.schedule_slots
                 WHERE id = '41000000-0000-0000-0000-000000000003') THEN
        RAISE EXCEPTION 'doctor A can read another hospital slot';
      END IF;
    END $$;

    -- Manager A: every week of their own hospital, drafts included.
    SELECT set_config('request.jwt.claim.sub', '21000000-0000-0000-0000-000000000001', true);
    DO $$ BEGIN
      IF (SELECT count(*) FROM public.schedules
          WHERE id::text LIKE '31000000-%') <> 2 THEN
        RAISE EXCEPTION 'manager A should see the draft and the published week';
      END IF;
      IF (SELECT count(*) FROM public.schedule_slots
          WHERE id::text LIKE '41000000-%') <> 2 THEN
        RAISE EXCEPTION 'manager A should see both slots of hospital A';
      END IF;
    END $$;

    -- Doctor B: published week of hospital B only.
    SELECT set_config('request.jwt.claim.sub', '21000000-0000-0000-0000-000000000003', true);
    DO $$ BEGIN
      IF (SELECT count(*) FROM public.schedules
          WHERE id::text LIKE '31000000-%') <> 1
         OR NOT EXISTS (SELECT 1 FROM public.schedules
                        WHERE id = '31000000-0000-0000-0000-000000000003') THEN
        RAISE EXCEPTION 'doctor B schedule isolation failed';
      END IF;
      IF (SELECT count(*) FROM public.schedule_slots
          WHERE id::text LIKE '41000000-%') <> 1 THEN
        RAISE EXCEPTION 'doctor B slot isolation failed';
      END IF;
    END $$;
    ROLLBACK;
    """
    result = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            CONTAINER,
            "psql",
            "-U",
            "postgres",
            "-d",
            "postgres",
            "-X",
            "-v",
            "ON_ERROR_STOP=1",
            "-q",
        ],
        input=sql,
        text=True,
        capture_output=True,
        check=False,
        timeout=60,
    )
    assert result.returncode == 0, result.stderr
