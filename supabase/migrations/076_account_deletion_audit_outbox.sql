-- The outbox survives Auth deletion and broker downtime. No identity or request
-- metadata is copied into the audit payload.
CREATE TABLE public.account_deletion_audit_outbox (
    operation_id uuid PRIMARY KEY REFERENCES public.account_deletion_operations(id),
    hospital_id uuid REFERENCES public.hospitals(id) ON DELETE SET NULL,
    details jsonb,
    ready boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    delivered_at timestamptz,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0,
    CHECK (NOT ready OR details IS NOT NULL)
);
ALTER TABLE public.account_deletion_audit_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_deletion_audit_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.account_deletion_audit_outbox TO service_role;
CREATE INDEX account_deletion_audit_outbox_pending_idx
    ON public.account_deletion_audit_outbox(next_attempt_at)
    WHERE ready AND delivered_at IS NULL;

CREATE FUNCTION public.prepare_account_deletion_audit(p_operation_id uuid, p_hospital_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.account_deletion_operations
      WHERE id = p_operation_id AND status = 'processing' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'deletion operation not processing'; END IF;
    INSERT INTO public.account_deletion_audit_outbox(operation_id, hospital_id)
      VALUES (p_operation_id, p_hospital_id) ON CONFLICT (operation_id) DO NOTHING;
    RETURN true;
END;
$$;

CREATE FUNCTION public.complete_account_deletion_with_audit(
    p_operation_id uuid, p_test_attempts_deleted integer,
    p_doubts_deleted integer, p_doubts_anonymized integer
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_status text;
BEGIN
    SELECT status INTO v_status FROM public.account_deletion_operations
      WHERE id = p_operation_id FOR UPDATE;
    IF v_status IS NULL OR v_status NOT IN ('processing', 'completed') THEN
      RAISE EXCEPTION 'deletion operation not processing';
    END IF;
    IF v_status = 'completed' THEN RETURN true; END IF;
    IF least(p_test_attempts_deleted, p_doubts_deleted, p_doubts_anonymized) < 0
       OR p_test_attempts_deleted IS NULL OR p_doubts_deleted IS NULL OR p_doubts_anonymized IS NULL THEN
      RAISE EXCEPTION 'invalid deletion counts';
    END IF;
    UPDATE public.account_deletion_audit_outbox SET ready = true, details = coalesce(details, jsonb_build_object(
      'test_attempts_deleted', p_test_attempts_deleted,
      'doubts_deleted', p_doubts_deleted,
      'doubts_anonymized', p_doubts_anonymized,
      'deletion_timestamp', now()
    )) WHERE operation_id = p_operation_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'deletion audit not prepared'; END IF;
    UPDATE public.account_deletion_operations SET status = 'completed', last_error_code = NULL
      WHERE id = p_operation_id;
    RETURN true;
END;
$$;

-- Save counts before Auth deletion so a lost final response remains recoverable.
CREATE FUNCTION public.record_account_deletion_cleanup(
    p_operation_id uuid, p_test_attempts_deleted integer,
    p_doubts_deleted integer, p_doubts_anonymized integer
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.account_deletion_operations
      WHERE id = p_operation_id AND status = 'processing' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'deletion operation not processing'; END IF;
    IF least(p_test_attempts_deleted, p_doubts_deleted, p_doubts_anonymized) < 0
       OR p_test_attempts_deleted IS NULL OR p_doubts_deleted IS NULL OR p_doubts_anonymized IS NULL THEN
      RAISE EXCEPTION 'invalid deletion counts';
    END IF;
    UPDATE public.account_deletion_audit_outbox SET details = coalesce(details, jsonb_build_object(
      'test_attempts_deleted', p_test_attempts_deleted,
      'doubts_deleted', p_doubts_deleted,
      'doubts_anonymized', p_doubts_anonymized,
      'deletion_timestamp', now()
    )) WHERE operation_id = p_operation_id AND NOT ready;
    IF NOT FOUND THEN RAISE EXCEPTION 'deletion audit not prepared'; END IF;
    RETURN true;
END;
$$;

CREATE FUNCTION public.deliver_account_deletion_audits(p_limit integer DEFAULT 100)
RETURNS TABLE(delivered_count integer, failed_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item public.account_deletion_audit_outbox%ROWTYPE;
BEGIN
    delivered_count := 0;
    failed_count := 0;
    -- Recover a crash after Auth deletion without declaring an existing account deleted.
    FOR item IN SELECT q.* FROM public.account_deletion_audit_outbox q
      JOIN public.account_deletion_operations o ON o.id = q.operation_id
      WHERE NOT q.ready AND q.details IS NOT NULL
        AND o.status IN ('processing', 'failed')
        AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = o.user_id)
        AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = o.user_id)
      ORDER BY q.created_at LIMIT greatest(1, least(p_limit, 500))
      FOR UPDATE OF o SKIP LOCKED
    LOOP
      UPDATE public.account_deletion_operations SET status = 'completed', last_error_code = NULL
        WHERE id = item.operation_id;
      UPDATE public.account_deletion_audit_outbox SET ready = true
        WHERE operation_id = item.operation_id;
    END LOOP;
    FOR item IN SELECT * FROM public.account_deletion_audit_outbox
      WHERE ready AND delivered_at IS NULL AND next_attempt_at <= now()
      ORDER BY next_attempt_at, operation_id
      LIMIT greatest(1, least(p_limit, 500)) FOR UPDATE SKIP LOCKED
    LOOP
      BEGIN
        -- A stable event ID also protects retries after an ambiguous response.
        INSERT INTO public.audit_logs(id, event_type, event_description, user_id, hospital_id, details, timestamp)
          VALUES (item.operation_id, 'ACCOUNT_DELETION', 'Account - Permanent Deletion (GDPR)',
            NULL, item.hospital_id, item.details, (item.details->>'deletion_timestamp')::timestamptz);
        UPDATE public.account_deletion_audit_outbox SET delivered_at = now(), attempts = attempts + 1
          WHERE operation_id = item.operation_id;
        delivered_count := delivered_count + 1;
      EXCEPTION WHEN OTHERS THEN
        -- The subtransaction rolls back both INSERT and delivery acknowledgement.
        UPDATE public.account_deletion_audit_outbox SET attempts = attempts + 1,
          next_attempt_at = now() + interval '5 minutes' WHERE operation_id = item.operation_id;
        failed_count := failed_count + 1;
      END;
    END LOOP;
    RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.prepare_account_deletion_audit(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_account_deletion_with_audit(uuid, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_account_deletion_cleanup(uuid, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.deliver_account_deletion_audits(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_account_deletion_audit(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_account_deletion_with_audit(uuid, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_account_deletion_cleanup(uuid, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.deliver_account_deletion_audits(integer) TO service_role;
