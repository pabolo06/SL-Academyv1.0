"""Real local Postgres/RLS coverage for the on-call import write boundary.

Run with ON_CALL_IMPORT_INTEGRATION_DOCKER_CONTAINER=supabase_db_Oslo. The
fixture is rolled back and never connects to the production project.
"""

import os
import subprocess

import pytest


CONTAINER = os.getenv("ON_CALL_IMPORT_INTEGRATION_DOCKER_CONTAINER")


@pytest.mark.skipif(not CONTAINER, reason="local Supabase container not configured")
def test_import_rows_and_idempotency_scope_are_isolated_between_hospitals() -> None:
    sql = """
    BEGIN;
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgname = 'validate_on_call_assignment_tenant_trigger' AND tgenabled <> 'D'
      ) THEN RAISE EXCEPTION 'assignment tenant trigger is inactive'; END IF;
      IF NOT EXISTS (
        SELECT 1 FROM pg_class WHERE oid = 'public.on_call_assignments'::regclass
        AND relrowsecurity
      ) THEN RAISE EXCEPTION 'assignment RLS is inactive'; END IF;
    END $$;
    INSERT INTO public.hospitals (id, name) VALUES
      ('10000000-0000-0000-0000-000000000001', 'Sprint 005 A'),
      ('10000000-0000-0000-0000-000000000002', 'Sprint 005 B');
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data) VALUES
      ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'manager-a@sprint005.local',
       '{"hospital_id":"10000000-0000-0000-0000-000000000001","full_name":"Manager A","role":"manager"}'),
      ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000',
       'authenticated', 'authenticated', 'manager-b@sprint005.local',
       '{"hospital_id":"10000000-0000-0000-0000-000000000002","full_name":"Manager B","role":"manager"}');
    -- Profiles are written explicitly, as the invite route does: since OSLO-23
    -- handle_new_user() no longer creates them from auth metadata.
    INSERT INTO public.profiles (id, hospital_id, full_name, role) VALUES
      ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
       'Manager A', 'manager'),
      ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002',
       'Manager B', 'manager')
    ON CONFLICT (id) DO UPDATE SET hospital_id = EXCLUDED.hospital_id,
      full_name = EXCLUDED.full_name, role = EXCLUDED.role;
    INSERT INTO public.on_call_specialties (id, hospital_id, name) VALUES
      ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Pediatria A'),
      ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'Pediatria B');
    INSERT INTO public.on_call_contacts (id, hospital_id, specialty_id, full_name, phone) VALUES
      ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
       '30000000-0000-0000-0000-000000000001', 'Dra A', '+5511999990001'),
      ('40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002',
       '30000000-0000-0000-0000-000000000002', 'Dra B', '+5511999990002');
    SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000001', true);
    DO $$ DECLARE blocked boolean := false; BEGIN
      IF (SELECT count(*) FROM public.on_call_contacts) <> 1 THEN
        RAISE EXCEPTION 'hospital A can read another hospital contact';
      END IF;
      INSERT INTO public.on_call_assignments
        (hospital_id, specialty_id, contact_id, starts_at, ends_at, created_by)
      VALUES
        ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
         '40000000-0000-0000-0000-000000000001', '2026-11-01 08:00+00',
         '2026-11-01 20:00+00', '20000000-0000-0000-0000-000000000001');
      BEGIN
        INSERT INTO public.on_call_assignments
          (hospital_id, specialty_id, contact_id, starts_at, ends_at, created_by)
        VALUES
          ('10000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002',
           '40000000-0000-0000-0000-000000000002', '2026-11-01 08:00+00',
           '2026-11-01 20:00+00', '20000000-0000-0000-0000-000000000001');
      EXCEPTION WHEN OTHERS THEN blocked := true; END;
      IF NOT blocked THEN RAISE EXCEPTION 'cross-hospital assignment insert succeeded'; END IF;
      blocked := false;
      BEGIN
        INSERT INTO public.on_call_assignments
          (hospital_id, specialty_id, contact_id, starts_at, ends_at, created_by)
        VALUES
          ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
           '40000000-0000-0000-0000-000000000001', '2026-11-02 08:00+00',
           '2026-11-02 20:00+00', '20000000-0000-0000-0000-000000000001'),
          ('10000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002',
           '40000000-0000-0000-0000-000000000002', '2026-11-02 08:00+00',
           '2026-11-02 20:00+00', '20000000-0000-0000-0000-000000000001');
      EXCEPTION WHEN OTHERS THEN blocked := true; END;
      IF NOT blocked OR (SELECT count(*) FROM public.on_call_assignments) <> 1 THEN
        RAISE EXCEPTION 'mixed-hospital batch was not atomic';
      END IF;
      blocked := false;
      BEGIN
        PERFORM public.claim_on_call_bulk_idempotency(
          'on_call.import:10000000-0000-0000-0000-000000000002:20000000-0000-0000-0000-000000000002',
          repeat('a', 64)::char(64));
      EXCEPTION WHEN OTHERS THEN blocked := true; END;
      IF NOT blocked THEN RAISE EXCEPTION 'cross-hospital import scope succeeded'; END IF;
    END $$;
    SELECT set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000002', true);
    DO $$ BEGIN
      IF (SELECT count(*) FROM public.on_call_assignments) <> 0 THEN
        RAISE EXCEPTION 'hospital B can read hospital A assignment';
      END IF;
      IF (SELECT count(*) FROM public.on_call_contacts) <> 1 THEN
        RAISE EXCEPTION 'hospital B contact isolation failed';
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
