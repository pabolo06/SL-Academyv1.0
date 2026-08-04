-- Durable, tenant-scoped state for manager AI enqueue operations.

CREATE TABLE IF NOT EXISTS public.ai_task_operations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL,
    task_type TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    payload JSONB NOT NULL,
    task_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'CREATED'
        CHECK (status IN ('CREATED', 'QUEUED', 'STARTED', 'SUCCESS', 'FAILURE', 'REVOKED')),
    result JSONB,
    error_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, hospital_id, endpoint, idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS ai_task_operations_task_id_idx
    ON public.ai_task_operations (task_id);
CREATE INDEX IF NOT EXISTS ai_task_operations_status_idx
    ON public.ai_task_operations (hospital_id, status, updated_at);

ALTER TABLE public.ai_task_operations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_task_operations_service_only ON public.ai_task_operations;
CREATE POLICY ai_task_operations_service_only ON public.ai_task_operations
    FOR ALL USING (false) WITH CHECK (false);

DROP TRIGGER IF EXISTS ai_task_operations_updated_at ON public.ai_task_operations;
CREATE TRIGGER ai_task_operations_updated_at
    BEFORE UPDATE ON public.ai_task_operations
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION public.claim_ai_task_operation(
    p_operation_id UUID,
    p_task_id TEXT,
    p_user_id UUID,
    p_hospital_id UUID,
    p_endpoint TEXT,
    p_task_type TEXT,
    p_idempotency_key TEXT,
    p_payload_hash TEXT,
    p_payload JSONB
)
RETURNS TABLE (
    operation_id UUID,
    operation_user_id UUID,
    operation_hospital_id UUID,
    operation_task_id TEXT,
    operation_status TEXT,
    operation_payload JSONB,
    operation_result JSONB,
    operation_error_code TEXT,
    replayed BOOLEAN,
    idempotency_conflict BOOLEAN
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_operation public.ai_task_operations%ROWTYPE;
BEGIN
    SELECT * INTO v_operation
    FROM public.ai_task_operations
    WHERE user_id = p_user_id
      AND hospital_id = p_hospital_id
      AND endpoint = p_endpoint
      AND idempotency_key = p_idempotency_key
    FOR UPDATE;

    IF FOUND THEN
        RETURN QUERY SELECT
            v_operation.id, v_operation.user_id, v_operation.hospital_id,
            v_operation.task_id, v_operation.status, v_operation.payload,
            v_operation.result, v_operation.error_code, TRUE,
            v_operation.payload_hash <> p_payload_hash;
        RETURN;
    END IF;

    INSERT INTO public.ai_task_operations (
        id, user_id, hospital_id, endpoint, task_type, idempotency_key,
        payload_hash, payload, task_id, status
    ) VALUES (
        p_operation_id, p_user_id, p_hospital_id, p_endpoint, p_task_type,
        p_idempotency_key, p_payload_hash, p_payload, p_task_id, 'CREATED'
    ) RETURNING * INTO v_operation;

    RETURN QUERY SELECT
        v_operation.id, v_operation.user_id, v_operation.hospital_id,
        v_operation.task_id, v_operation.status, v_operation.payload,
        v_operation.result, v_operation.error_code, FALSE, FALSE;
EXCEPTION WHEN unique_violation THEN
    SELECT * INTO v_operation
    FROM public.ai_task_operations
    WHERE user_id = p_user_id
      AND hospital_id = p_hospital_id
      AND endpoint = p_endpoint
      AND idempotency_key = p_idempotency_key
    FOR UPDATE;
    RETURN QUERY SELECT
        v_operation.id, v_operation.user_id, v_operation.hospital_id,
        v_operation.task_id, v_operation.status, v_operation.payload,
        v_operation.result, v_operation.error_code, TRUE,
        v_operation.payload_hash <> p_payload_hash;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_ai_task_processing(
    p_operation_id UUID,
    p_task_id TEXT,
    p_hospital_id UUID
)
RETURNS TABLE (
    operation_id UUID,
    operation_status TEXT,
    operation_task_id TEXT,
    operation_payload JSONB,
    operation_result JSONB,
    claimed BOOLEAN
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_operation public.ai_task_operations%ROWTYPE;
BEGIN
    SELECT * INTO v_operation
    FROM public.ai_task_operations
    WHERE id = p_operation_id
      AND hospital_id = p_hospital_id
      AND task_id = p_task_id
    FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;

    IF v_operation.status IN ('CREATED', 'QUEUED') THEN
        UPDATE public.ai_task_operations
        SET status = 'STARTED', updated_at = now()
        WHERE id = v_operation.id;
        RETURN QUERY SELECT v_operation.id, 'STARTED'::TEXT, v_operation.task_id,
            v_operation.payload, v_operation.result, TRUE;
        RETURN;
    END IF;

    RETURN QUERY SELECT v_operation.id, v_operation.status, v_operation.task_id,
        v_operation.payload, v_operation.result, FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION public.transition_ai_task_operation(
    p_operation_id UUID,
    p_expected_status TEXT,
    p_next_status TEXT,
    p_task_id TEXT DEFAULT NULL,
    p_result JSONB DEFAULT NULL,
    p_error_code TEXT DEFAULT NULL
)
RETURNS TABLE (
    operation_id UUID,
    operation_status TEXT,
    operation_task_id TEXT,
    operation_result JSONB,
    operation_error_code TEXT,
    updated BOOLEAN
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_operation public.ai_task_operations%ROWTYPE;
BEGIN
    SELECT * INTO v_operation
    FROM public.ai_task_operations
    WHERE id = p_operation_id
    FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;

    IF v_operation.status <> p_expected_status THEN
        RETURN QUERY SELECT v_operation.id, v_operation.status, v_operation.task_id,
            v_operation.result, v_operation.error_code, FALSE;
        RETURN;
    END IF;

    UPDATE public.ai_task_operations
    SET status = p_next_status,
        task_id = COALESCE(p_task_id, task_id),
        result = COALESCE(p_result, result),
        error_code = p_error_code,
        updated_at = now()
    WHERE id = v_operation.id
    RETURNING * INTO v_operation;

    RETURN QUERY SELECT v_operation.id, v_operation.status, v_operation.task_id,
        v_operation.result, v_operation.error_code, TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_ai_task_operation(UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_ai_task_processing(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.transition_ai_task_operation(UUID, TEXT, TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_task_operation(UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_ai_task_processing(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.transition_ai_task_operation(UUID, TEXT, TEXT, TEXT, JSONB, TEXT) TO service_role;
