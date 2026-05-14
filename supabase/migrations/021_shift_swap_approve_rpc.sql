-- Sprint 3 Hardening: RPC com SELECT FOR UPDATE para prevenir race conditions
-- em aprovações concorrentes de trocas de plantão.

-- ── approve_shift_swap_atomic ─────────────────────────────────────────────────
-- Executa a aprovação como transação atômica com lock pessimista no slot.
-- Retorna o registro atualizado ou levanta exceção se o slot já foi tomado.

CREATE OR REPLACE FUNCTION approve_shift_swap_atomic(
    p_request_id  UUID,
    p_manager_id  UUID,
    p_hospital_id UUID
)
RETURNS SETOF shift_swap_requests
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_swap   shift_swap_requests;
    v_slot   schedule_slots;
BEGIN
    -- 1. Lock the swap request row to prevent concurrent approvals
    SELECT * INTO v_swap
    FROM shift_swap_requests
    WHERE id = p_request_id
      AND hospital_id = p_hospital_id
    FOR UPDATE NOWAIT;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'swap_not_found' USING ERRCODE = 'P0001';
    END IF;

    IF v_swap.status <> 'PENDING_MANAGER' THEN
        RAISE EXCEPTION 'swap_not_pending: current status is %', v_swap.status
            USING ERRCODE = 'P0002';
    END IF;

    -- 2. Lock the schedule slot row to prevent two doctors taking the same shift
    SELECT * INTO v_slot
    FROM schedule_slots
    WHERE id = v_swap.slot_id
    FOR UPDATE NOWAIT;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'slot_not_found' USING ERRCODE = 'P0003';
    END IF;

    -- Sanity: slot must still belong to the original requester
    IF v_slot.doctor_id <> v_swap.requester_id THEN
        RAISE EXCEPTION 'slot_already_reassigned' USING ERRCODE = 'P0004';
    END IF;

    -- 3. Update swap status to APPROVED_MANUAL
    UPDATE shift_swap_requests
    SET
        status      = 'APPROVED_MANUAL',
        reviewed_by = p_manager_id,
        reviewed_at = NOW()
    WHERE id = p_request_id;

    -- 4. Reassign the slot to the target doctor
    UPDATE schedule_slots
    SET doctor_id = v_swap.target_id
    WHERE id = v_swap.slot_id;

    -- 5. Return the updated swap record
    RETURN QUERY
        SELECT * FROM shift_swap_requests WHERE id = p_request_id;
END;
$$;

-- Only the service role (backend workers) may call this function directly.
-- RLS on the underlying tables still applies for direct queries.
REVOKE EXECUTE ON FUNCTION approve_shift_swap_atomic FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION approve_shift_swap_atomic TO service_role;


-- ── cancel_shift_swap_atomic ──────────────────────────────────────────────────
-- Soft-cancels a pending swap request, used when doctor withdraws.

CREATE OR REPLACE FUNCTION cancel_shift_swap_atomic(
    p_request_id  UUID,
    p_requester_id UUID,
    p_hospital_id UUID
)
RETURNS SETOF shift_swap_requests
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_swap shift_swap_requests;
BEGIN
    SELECT * INTO v_swap
    FROM shift_swap_requests
    WHERE id = p_request_id
      AND hospital_id = p_hospital_id
      AND requester_id = p_requester_id
    FOR UPDATE NOWAIT;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'swap_not_found_or_unauthorized' USING ERRCODE = 'P0001';
    END IF;

    IF v_swap.status NOT IN ('PENDING_PEER', 'PENDING_MANAGER') THEN
        RAISE EXCEPTION 'swap_not_cancellable: current status is %', v_swap.status
            USING ERRCODE = 'P0002';
    END IF;

    UPDATE shift_swap_requests
    SET status = 'CANCELLED'
    WHERE id = p_request_id;

    RETURN QUERY
        SELECT * FROM shift_swap_requests WHERE id = p_request_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION cancel_shift_swap_atomic FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION cancel_shift_swap_atomic TO service_role;
