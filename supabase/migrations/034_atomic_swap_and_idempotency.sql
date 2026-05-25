-- Sprint: Concurrency hardening for swap approvals and idempotency reservations.
--
-- approve_shift_swap_atomic uses the required atomic status transition:
--   UPDATE shift_swap_requests
--   SET status = ...
--   WHERE id = $1 AND status = 'PENDING_MANAGER'
--   RETURNING *
--
-- The schedule slot update runs in the same PostgreSQL function call, so both
-- changes commit or roll back as one transaction.

DROP FUNCTION IF EXISTS approve_shift_swap_atomic(UUID, UUID, UUID);
DROP FUNCTION IF EXISTS approve_shift_swap_atomic(UUID, UUID, UUID, TEXT);

CREATE OR REPLACE FUNCTION approve_shift_swap_atomic(
    p_request_id  UUID,
    p_manager_id  UUID,
    p_hospital_id UUID,
    p_new_status  TEXT DEFAULT 'APPROVED_MANUAL'
)
RETURNS SETOF shift_swap_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_swap shift_swap_requests;
    v_slot schedule_slots;
BEGIN
    IF p_new_status NOT IN ('APPROVED_MANUAL', 'APPROVED_AUTO') THEN
        RAISE EXCEPTION 'invalid_swap_status: %', p_new_status USING ERRCODE = 'P0005';
    END IF;

    UPDATE shift_swap_requests
    SET
        status      = p_new_status::shift_swap_status,
        reviewed_by = p_manager_id,
        reviewed_at = NOW()
    WHERE id = p_request_id
      AND hospital_id = p_hospital_id
      AND status = 'PENDING_MANAGER'::shift_swap_status
    RETURNING * INTO v_swap;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'swap_not_pending' USING ERRCODE = 'P0002';
    END IF;

    UPDATE schedule_slots
    SET doctor_id = v_swap.target_id
    WHERE id = v_swap.slot_id
      AND doctor_id = v_swap.requester_id
    RETURNING * INTO v_slot;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'slot_already_reassigned' USING ERRCODE = 'P0004';
    END IF;

    RETURN NEXT v_swap;
END;
$$;

REVOKE EXECUTE ON FUNCTION approve_shift_swap_atomic(UUID, UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION approve_shift_swap_atomic(UUID, UUID, UUID, TEXT) TO service_role;

-- Allow atomic "claim first, fill response later" idempotency reservations.
ALTER TABLE idempotency_logs
    ALTER COLUMN response DROP NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'idempotency_logs'::regclass
          AND conname = 'idempotency_logs_idempotency_key_endpoint_key'
    ) THEN
        ALTER TABLE idempotency_logs
            ADD CONSTRAINT idempotency_logs_idempotency_key_endpoint_key
            UNIQUE (idempotency_key, endpoint);
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION claim_idempotency_log(
    p_idempotency_key TEXT,
    p_endpoint TEXT
)
RETURNS SETOF idempotency_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
        INSERT INTO idempotency_logs (idempotency_key, endpoint, response)
        VALUES (p_idempotency_key, p_endpoint, NULL)
        ON CONFLICT (idempotency_key, endpoint) DO NOTHING
        RETURNING *;
END;
$$;

REVOKE EXECUTE ON FUNCTION claim_idempotency_log(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_idempotency_log(TEXT, TEXT) TO service_role;
