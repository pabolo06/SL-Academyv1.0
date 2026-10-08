-- Durable, scoped idempotency for on-call bulk assignments.
-- The raw Idempotency-Key is never persisted: only a server-side HMAC exists.

CREATE TABLE IF NOT EXISTS public.on_call_bulk_idempotency_operations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope TEXT NOT NULL,
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    actor_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    key_hmac CHAR(64) NOT NULL CHECK (key_hmac ~ '^[0-9a-f]{64}$'),
    response JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    CONSTRAINT on_call_bulk_idempotency_scope_format CHECK (
        scope = 'on_call.assignments.bulk:' || hospital_id::TEXT || ':' || actor_id::TEXT
    ),
    CONSTRAINT on_call_bulk_idempotency_key_scope_unique UNIQUE (scope, key_hmac),
    CONSTRAINT on_call_bulk_idempotency_response_shape CHECK (
        response IS NULL
        OR (
            jsonb_typeof(response) = 'object'
            AND response ? 'created_count'
            AND (response ->> 'created_count') ~ '^[1-9][0-9]*$'
            AND response - 'created_count' = '{}'::JSONB
        )
    )
);

CREATE INDEX IF NOT EXISTS on_call_bulk_idempotency_pending_idx
    ON public.on_call_bulk_idempotency_operations (created_at)
    WHERE response IS NULL;

ALTER TABLE public.on_call_bulk_idempotency_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.on_call_bulk_idempotency_operations FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.assert_on_call_bulk_idempotency_scope(p_scope TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_manager()
       OR auth.uid() IS NULL
       OR p_scope <> 'on_call.assignments.bulk:' || public.user_hospital_id()::TEXT || ':' || auth.uid()::TEXT THEN
        RAISE EXCEPTION 'on_call_bulk_idempotency_scope_forbidden' USING ERRCODE = '42501';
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
    IF p_key_hmac !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'on_call_bulk_idempotency_key_invalid' USING ERRCODE = '22023';
    END IF;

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
    DELETE FROM public.on_call_bulk_idempotency_operations
    WHERE scope = p_scope AND key_hmac = p_key_hmac AND response IS NULL;
    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_on_call_bulk_idempotency_scope(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_on_call_bulk_idempotency(TEXT, CHAR(64)) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_on_call_bulk_idempotency(TEXT, CHAR(64), JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.release_on_call_bulk_idempotency(TEXT, CHAR(64)) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_on_call_bulk_idempotency(TEXT, CHAR(64)) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_on_call_bulk_idempotency(TEXT, CHAR(64), JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.release_on_call_bulk_idempotency(TEXT, CHAR(64)) TO authenticated;
