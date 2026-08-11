-- Account deletion claim and global revocation hardening.

CREATE UNIQUE INDEX IF NOT EXISTS session_revocations_global_account_deleted_idx
    ON public.session_revocations (user_id, reason)
    WHERE session_id IS NULL
      AND jti IS NULL
      AND reason = 'account_deleted';

DROP TRIGGER IF EXISTS account_deletion_operations_updated_at
    ON public.account_deletion_operations;

CREATE TRIGGER account_deletion_operations_updated_at
    BEFORE UPDATE ON public.account_deletion_operations
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION public.claim_account_deletion_operation(p_user_id UUID)
RETURNS TABLE (
    operation_id UUID,
    operation_user_id UUID,
    operation_status TEXT,
    claimed BOOLEAN,
    error_code TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_operation public.account_deletion_operations%ROWTYPE;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'account_deletion_user_required';
    END IF;

    -- This is deliberately the first write in the saga. The operation claim
    -- is committed only when the durable global revocation also succeeds.
    INSERT INTO public.session_revocations (user_id, session_id, jti, reason)
    VALUES (p_user_id, NULL, NULL, 'account_deleted')
    ON CONFLICT DO NOTHING;

    SELECT *
    INTO v_operation
    FROM public.account_deletion_operations
    WHERE user_id = p_user_id
      AND status IN ('pending', 'processing', 'failed')
    ORDER BY created_at
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
        IF v_operation.status = 'processing'
           AND v_operation.updated_at >= NOW() - INTERVAL '15 minutes' THEN
            RETURN QUERY SELECT
                v_operation.id,
                v_operation.user_id,
                v_operation.status,
                FALSE,
                v_operation.last_error_code;
            RETURN;
        END IF;

        -- Keep the sanitized code visible while a retry is processing. A
        -- successful completion clears it explicitly in the application.
        UPDATE public.account_deletion_operations
        SET status = 'processing', updated_at = NOW()
        WHERE id = v_operation.id;

        RETURN QUERY SELECT
            v_operation.id,
            v_operation.user_id,
            'processing'::TEXT,
            TRUE,
            NULL::TEXT;
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.account_deletion_operations
        WHERE user_id = p_user_id
          AND status = 'completed'
    ) THEN
        SELECT *
        INTO v_operation
        FROM public.account_deletion_operations
        WHERE user_id = p_user_id
          AND status = 'completed'
        ORDER BY created_at DESC
        LIMIT 1;

        RETURN QUERY SELECT
            v_operation.id,
            v_operation.user_id,
            v_operation.status,
            FALSE,
            v_operation.last_error_code;
        RETURN;
    END IF;

    INSERT INTO public.account_deletion_operations (user_id, status)
    VALUES (p_user_id, 'processing')
    RETURNING * INTO v_operation;

    RETURN QUERY SELECT
        v_operation.id,
        v_operation.user_id,
        v_operation.status,
        TRUE,
        v_operation.last_error_code;
EXCEPTION
    WHEN unique_violation THEN
        SELECT *
        INTO v_operation
        FROM public.account_deletion_operations
        WHERE user_id = p_user_id
          AND status IN ('pending', 'processing', 'failed')
        ORDER BY created_at
        LIMIT 1
        FOR UPDATE;

        RETURN QUERY SELECT
            v_operation.id,
            v_operation.user_id,
            v_operation.status,
            FALSE,
            v_operation.last_error_code;
END;
$$;

-- Reconciliation releases claims left behind by a crashed request. The next
-- retry calls claim_account_deletion_operation and resumes the saga idempotently.
CREATE OR REPLACE FUNCTION public.reconcile_account_deletion_operation(p_user_id UUID)
RETURNS TABLE (
    operation_id UUID,
    operation_user_id UUID,
    operation_status TEXT,
    claimed BOOLEAN,
    error_code TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_operation public.account_deletion_operations%ROWTYPE;
BEGIN
    IF p_user_id IS NULL THEN
        RAISE EXCEPTION 'account_deletion_user_required';
    END IF;

    INSERT INTO public.session_revocations (user_id, session_id, jti, reason)
    VALUES (p_user_id, NULL, NULL, 'account_deleted')
    ON CONFLICT DO NOTHING;

    SELECT *
    INTO v_operation
    FROM public.account_deletion_operations
    WHERE user_id = p_user_id
      AND status = 'processing'
      AND updated_at < NOW() - INTERVAL '15 minutes'
    ORDER BY created_at
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    UPDATE public.account_deletion_operations
    SET status = 'pending',
        last_error_code = COALESCE(last_error_code, 'ACCOUNT_DELETION_RECONCILED'),
        updated_at = NOW()
    WHERE id = v_operation.id
    RETURNING * INTO v_operation;

    RETURN QUERY SELECT
        v_operation.id,
        v_operation.user_id,
        v_operation.status,
        TRUE,
        v_operation.last_error_code;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_account_deletion_operation(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_account_deletion_operation(UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_account_deletion_operation(UUID) TO service_role;
REVOKE ALL ON FUNCTION public.reconcile_account_deletion_operation(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reconcile_account_deletion_operation(UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_account_deletion_operation(UUID) TO service_role;
