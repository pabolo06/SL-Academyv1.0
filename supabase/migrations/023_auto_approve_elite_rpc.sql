-- Sprint 2 Hardening: RPC atômica para autoaprovação Elite (APPROVED_AUTO).
-- Executa INSERT do swap + UPDATE do slot em uma única transação com lock pessimista,
-- evitando que dois médicos Elite peguem o mesmo turno simultaneamente.

CREATE OR REPLACE FUNCTION auto_approve_shift_swap_atomic(
    p_hospital_id   UUID,
    p_requester_id  UUID,
    p_target_id     UUID,
    p_slot_id       UUID,
    p_reason        TEXT,
    p_auto_reason   JSONB
)
RETURNS SETOF shift_swap_requests
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_slot   schedule_slots;
    v_new_id UUID;
BEGIN
    -- 1. Lock the slot to prevent concurrent Elite auto-approvals for the same shift
    SELECT * INTO v_slot
    FROM schedule_slots
    WHERE id = p_slot_id
    FOR UPDATE NOWAIT;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'slot_not_found' USING ERRCODE = 'P0001';
    END IF;

    -- 2. Slot must still belong to the requester (no concurrent change between validation and here)
    IF v_slot.doctor_id <> p_requester_id THEN
        RAISE EXCEPTION 'slot_already_reassigned: current owner is %', v_slot.doctor_id
            USING ERRCODE = 'P0002';
    END IF;

    -- 3. Insert the swap request already in APPROVED_AUTO state
    INSERT INTO shift_swap_requests (
        hospital_id, requester_id, target_id, slot_id,
        reason, status, auto_approved_reason
    )
    VALUES (
        p_hospital_id, p_requester_id, p_target_id, p_slot_id,
        p_reason, 'APPROVED_AUTO'::shift_swap_status, p_auto_reason
    )
    RETURNING id INTO v_new_id;

    -- 4. Reassign the slot atomically
    UPDATE schedule_slots
    SET doctor_id = p_target_id
    WHERE id = p_slot_id;

    -- 5. Return the inserted record
    RETURN QUERY
        SELECT * FROM shift_swap_requests WHERE id = v_new_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION auto_approve_shift_swap_atomic FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION auto_approve_shift_swap_atomic TO service_role;
