"""Exercise durable audit delivery against disposable PostgreSQL, never production."""

import os
import subprocess
from pathlib import Path

import pytest

CONTAINER = os.getenv("OSLO_DELETION_VALIDATION_CONTAINER")


@pytest.mark.skipif(not CONTAINER, reason="disposable audit PostgreSQL not configured")
def test_durable_audit_failure_retry_and_atomic_completion():
    migration = (
        Path(__file__).resolve().parents[2]
        / "supabase/migrations/076_account_deletion_audit_outbox.sql"
    ).read_text(encoding="utf-8")
    sql = (
        """
    BEGIN;
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE TABLE public.hospitals(id uuid PRIMARY KEY);
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE TABLE public.profiles(id uuid PRIMARY KEY);
    CREATE TABLE public.account_deletion_operations(id uuid PRIMARY KEY, status text, last_error_code text, user_id uuid);
    CREATE TABLE public.audit_logs(id uuid PRIMARY KEY, event_type text, event_description text,
      user_id uuid, hospital_id uuid, details jsonb, timestamp timestamptz);
    INSERT INTO public.hospitals VALUES ('10000000-0000-0000-0000-000000000001');
    INSERT INTO public.account_deletion_operations VALUES
      ('20000000-0000-0000-0000-000000000001','processing',NULL,'30000000-0000-0000-0000-000000000001');
    """
        + migration
        + """
    DO $$ BEGIN
      IF has_function_privilege('authenticated','public.deliver_account_deletion_audits(integer)','EXECUTE')
         OR has_function_privilege('anon','public.prepare_account_deletion_audit(uuid,uuid)','EXECUTE')
         OR has_function_privilege('authenticated','public.complete_account_deletion_with_audit(uuid,integer,integer,integer)','EXECUTE')
         OR has_table_privilege('authenticated','public.account_deletion_audit_outbox','SELECT') THEN
        RAISE EXCEPTION 'client roles can access deletion outbox';
      END IF;
    END $$;
    SET LOCAL ROLE service_role;
    SELECT public.prepare_account_deletion_audit('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001');
    SELECT public.prepare_account_deletion_audit('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001');
    DO $$ BEGIN
      IF (SELECT delivered_count FROM public.deliver_account_deletion_audits())<>0 THEN
        RAISE EXCEPTION 'unfinished deletion emitted event';
      END IF;
    END $$;
    RESET ROLE;
    CREATE FUNCTION public.reject_completion() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'operation persistence unavailable'; END $$;
    CREATE TRIGGER reject_completion BEFORE UPDATE ON public.account_deletion_operations
      FOR EACH ROW EXECUTE FUNCTION public.reject_completion();
    DO $$ BEGIN
      BEGIN
        PERFORM public.complete_account_deletion_with_audit('20000000-0000-0000-0000-000000000001',2,3,4);
        RAISE EXCEPTION 'expected completion failure';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'operation persistence unavailable' THEN RAISE; END IF;
      END;
      IF (SELECT ready FROM public.account_deletion_audit_outbox) THEN
        RAISE EXCEPTION 'completion did not roll back enqueue';
      END IF;
    END $$;
    DROP TRIGGER reject_completion ON public.account_deletion_operations;
    SET LOCAL ROLE service_role;
    SELECT public.complete_account_deletion_with_audit('20000000-0000-0000-0000-000000000001',2,3,4);
    SELECT public.complete_account_deletion_with_audit('20000000-0000-0000-0000-000000000001',0,0,0);
    RESET ROLE;
    CREATE FUNCTION public.reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'audit insert unavailable'; END $$;
    CREATE TRIGGER reject_audit BEFORE INSERT ON public.audit_logs
      FOR EACH ROW EXECUTE FUNCTION public.reject_audit();
    SET LOCAL ROLE service_role;
    DO $$ BEGIN
      IF (SELECT failed_count FROM public.deliver_account_deletion_audits())<>1 THEN
        RAISE EXCEPTION 'failed audit not retained';
      END IF;
    END $$;
    RESET ROLE;
    DO $$ BEGIN
      IF (SELECT status FROM public.account_deletion_operations)<>'completed'
         OR (SELECT delivered_at IS NOT NULL FROM public.account_deletion_audit_outbox)
         OR (SELECT attempts FROM public.account_deletion_audit_outbox)<>1
         OR (SELECT count(*) FROM public.audit_logs)<>0 THEN
        RAISE EXCEPTION 'failure corrupted operation or audit state';
      END IF;
    END $$;
    DROP TRIGGER reject_audit ON public.audit_logs;
    UPDATE public.account_deletion_audit_outbox SET next_attempt_at=now()-interval '1 second';
    SET LOCAL ROLE service_role;
    SELECT * FROM public.deliver_account_deletion_audits();
    SELECT * FROM public.deliver_account_deletion_audits();
    RESET ROLE;
    DO $$ BEGIN
      IF (SELECT count(*) FROM public.audit_logs)<>1
         OR (SELECT details->>'test_attempts_deleted' FROM public.audit_logs)<>'2'
         OR (SELECT details->>'doubts_deleted' FROM public.audit_logs)<>'3'
         OR (SELECT details->>'doubts_anonymized' FROM public.audit_logs)<>'4'
         OR (SELECT user_id IS NOT NULL FROM public.audit_logs)
         OR (SELECT delivered_at IS NULL FROM public.account_deletion_audit_outbox) THEN
        RAISE EXCEPTION 'retry lost counts, leaked identity, or duplicated event';
      END IF;
    END $$;
    -- Auth still exists: a staged event must not falsely report account deletion.
    INSERT INTO public.account_deletion_operations VALUES
      ('20000000-0000-0000-0000-000000000002','processing',NULL,'30000000-0000-0000-0000-000000000002');
    INSERT INTO auth.users VALUES ('30000000-0000-0000-0000-000000000002');
    SELECT public.prepare_account_deletion_audit('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001');
    SELECT public.record_account_deletion_cleanup('20000000-0000-0000-0000-000000000002',7,8,9);
    SELECT * FROM public.deliver_account_deletion_audits();
    DO $$ BEGIN
      IF (SELECT count(*) FROM public.audit_logs)<>1 THEN RAISE EXCEPTION 'Auth still exists'; END IF;
    END $$;
    -- Simulate a crash after Auth deletion and before finalization.
    DELETE FROM auth.users;
    SELECT * FROM public.deliver_account_deletion_audits();
    SELECT * FROM public.deliver_account_deletion_audits();
    DO $$ BEGIN
      IF (SELECT count(*) FROM public.audit_logs)<>2
         OR (SELECT details->>'test_attempts_deleted' FROM public.audit_logs
           WHERE id='20000000-0000-0000-0000-000000000002')<>'7'
         OR (SELECT status FROM public.account_deletion_operations
           WHERE id='20000000-0000-0000-0000-000000000002')<>'completed' THEN
        RAISE EXCEPTION 'lost final response not recovered idempotently';
      END IF;
    END $$;
    ROLLBACK;
    """
    )
    result = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            CONTAINER,
            "psql",
            "-U",
            "postgres",
            "-v",
            "ON_ERROR_STOP=1",
        ],
        input=sql,
        text=True,
        capture_output=True,
    )
    assert result.returncode == 0, result.stderr
