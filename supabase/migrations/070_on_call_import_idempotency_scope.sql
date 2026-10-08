-- Extend durable on-call idempotency for spreadsheet imports.
-- This migration intentionally changes neither roster/domain tables nor the
-- existing manual bulk endpoint contract. Raw keys, file hashes, receipts and
-- canonical import contexts are never persisted.

ALTER TABLE public.on_call_bulk_idempotency_operations
    DROP CONSTRAINT IF EXISTS on_call_bulk_idempotency_scope_format;

ALTER TABLE public.on_call_bulk_idempotency_operations
    ADD CONSTRAINT on_call_bulk_idempotency_scope_format CHECK (
        scope = 'on_call.assignments.bulk:' || hospital_id::TEXT || ':' || actor_id::TEXT
        OR scope = 'on_call.import:' || hospital_id::TEXT || ':' || actor_id::TEXT
    );

CREATE OR REPLACE FUNCTION public.assert_on_call_bulk_idempotency_scope(p_scope TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_hospital_id UUID := public.user_hospital_id();
    v_actor_id UUID := auth.uid();
BEGIN
    IF NOT public.is_manager()
       OR v_actor_id IS NULL
       OR v_hospital_id IS NULL
       OR (
           p_scope <> 'on_call.assignments.bulk:' || v_hospital_id::TEXT || ':' || v_actor_id::TEXT
           AND p_scope <> 'on_call.import:' || v_hospital_id::TEXT || ':' || v_actor_id::TEXT
       ) THEN
        RAISE EXCEPTION 'on_call_bulk_idempotency_scope_forbidden' USING ERRCODE = '42501';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_on_call_bulk_idempotency_key(p_key_hmac CHAR(64))
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF p_key_hmac IS NULL OR p_key_hmac !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'on_call_bulk_idempotency_key_invalid' USING ERRCODE = '22023';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_on_call_bulk_idempotency(
    p_scope TEXT,
    p_key_hmac CHAR(64)
)
RETURNS TABLE(claimed BOOLEAN, response JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_operation public.on_call_bulk_idempotency_operations%ROWTYPE;
BEGIN
    PERFORM public.assert_on_call_bulk_idempotency_scope(p_scope);
    PERFORM public.assert_on_call_bulk_idempotency_key(p_key_hmac);

    INSERT INTO public.on_call_bulk_idempotency_operations (
        scope, hospital_id, actor_id, key_hmac
    ) VALUES (
        p_scope, public.user_hospital_id(), auth.uid(), p_key_hmac
    )
    ON CONFLICT (scope, key_hmac) DO NOTHING
    RETURNING * INTO v_operation;

    IF FOUND THEN
        RETURN QUERY SELECT TRUE, NULL::JSONB;
        RETURN;
    END IF;

    SELECT * INTO v_operation
    FROM public.on_call_bulk_idempotency_operations
    WHERE scope = p_scope AND key_hmac = p_key_hmac;
    RETURN QUERY SELECT FALSE, v_operation.response;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_on_call_bulk_idempotency(
    p_scope TEXT,
    p_key_hmac CHAR(64),
    p_response JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    PERFORM public.assert_on_call_bulk_idempotency_scope(p_scope);
    PERFORM public.assert_on_call_bulk_idempotency_key(p_key_hmac);
    IF p_response IS NULL
       OR jsonb_typeof(p_response) <> 'object'
       OR p_response - 'created_count' <> '{}'::JSONB
       OR NOT p_response ? 'created_count'
       OR (p_response ->> 'created_count') !~ '^[1-9][0-9]*$' THEN
        RAISE EXCEPTION 'on_call_bulk_idempotency_response_invalid' USING ERRCODE = '22023';
    END IF;

    UPDATE public.on_call_bulk_idempotency_operations
    SET response = p_response, completed_at = NOW()
    WHERE scope = p_scope AND key_hmac = p_key_hmac AND response IS NULL;
    RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_on_call_bulk_idempotency(
    p_scope TEXT,
    p_key_hmac CHAR(64)
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    PERFORM public.assert_on_call_bulk_idempotency_scope(p_scope);
    PERFORM public.assert_on_call_bulk_idempotency_key(p_key_hmac);
    DELETE FROM public.on_call_bulk_idempotency_operations
    WHERE scope = p_scope AND key_hmac = p_key_hmac AND response IS NULL;
    RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_on_call_bulk_idempotency_state(
    p_scope TEXT,
    p_key_hmac CHAR(64)
)
RETURNS TABLE(state TEXT, response JSONB)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_response JSONB;
BEGIN
    PERFORM public.assert_on_call_bulk_idempotency_scope(p_scope);
    PERFORM public.assert_on_call_bulk_idempotency_key(p_key_hmac);

    SELECT operation.response INTO v_response
    FROM public.on_call_bulk_idempotency_operations AS operation
    WHERE operation.scope = p_scope AND operation.key_hmac = p_key_hmac;

    IF NOT FOUND THEN
        RETURN QUERY SELECT 'not_found'::TEXT, NULL::JSONB;
    ELSIF v_response IS NULL THEN
        RETURN QUERY SELECT 'pending'::TEXT, NULL::JSONB;
    ELSE
        RETURN QUERY SELECT 'completed'::TEXT, v_response;
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_on_call_bulk_idempotency_scope(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assert_on_call_bulk_idempotency_key(CHAR(64)) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_on_call_bulk_idempotency(TEXT, CHAR(64)) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_on_call_bulk_idempotency(TEXT, CHAR(64), JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.release_on_call_bulk_idempotency(TEXT, CHAR(64)) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_on_call_bulk_idempotency_state(TEXT, CHAR(64)) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.claim_on_call_bulk_idempotency(TEXT, CHAR(64)) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_on_call_bulk_idempotency(TEXT, CHAR(64), JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.release_on_call_bulk_idempotency(TEXT, CHAR(64)) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_on_call_bulk_idempotency_state(TEXT, CHAR(64)) TO authenticated;
