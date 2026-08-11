-- Operational reservations for pending invite resends.
-- This table is not product history and must never contain invite links,
-- tokens, or raw Auth responses. No link, email, token, or Auth payload is
-- stored in this operational table.

CREATE TABLE public.invite_resend_operations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    invited_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'reserved'
        CHECK (status IN ('reserved', 'completed', 'released')),
    idempotency_key VARCHAR(255) NOT NULL,
    endpoint VARCHAR(255) NOT NULL,
    reserved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    lease_expires_at TIMESTAMPTZ
        DEFAULT (NOW() + INTERVAL '5 minutes'),
    auth_call_started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    released_at TIMESTAMPTZ,
    -- Only a category is retained; no link, email, token, or Auth payload is
    -- stored in this operational table.
    completion_category TEXT,
    CONSTRAINT invite_resend_reserved_state CHECK (
        status <> 'reserved'
        OR (completed_at IS NULL AND released_at IS NULL AND lease_expires_at IS NOT NULL
            AND completion_category IS NULL)
    ),
    CONSTRAINT invite_resend_completed_state CHECK (
        status <> 'completed'
        OR (completed_at IS NOT NULL AND auth_call_started_at IS NOT NULL
            AND released_at IS NULL AND lease_expires_at IS NULL
            AND completion_category IN ('confirmed', 'ambiguous'))
    ),
    CONSTRAINT invite_resend_released_state CHECK (
        status <> 'released'
        OR (released_at IS NOT NULL AND auth_call_started_at IS NULL
            AND completed_at IS NULL AND lease_expires_at IS NULL
            AND completion_category IS NULL)
    )
);

-- A released reservation is intentionally absent from this uniqueness scope:
-- it proves that Auth was never called and can be retried with a new key.
CREATE UNIQUE INDEX invite_resend_idempotency_idx
    ON public.invite_resend_operations (idempotency_key, endpoint)
    WHERE status IN ('reserved', 'completed');

CREATE INDEX invite_resend_quota_completed_idx
    ON public.invite_resend_operations (hospital_id, invited_user_id, completed_at)
    WHERE status = 'completed';

CREATE INDEX invite_resend_active_reservations_idx
    ON public.invite_resend_operations (hospital_id, invited_user_id, reserved_at)
    WHERE status = 'reserved';

CREATE INDEX invite_resend_single_active_idx
    ON public.invite_resend_operations (hospital_id, invited_user_id)
    WHERE status = 'reserved';

CREATE INDEX invite_resend_expired_leases_idx
    ON public.invite_resend_operations (lease_expires_at)
    WHERE status = 'reserved';

COMMENT ON TABLE public.invite_resend_operations IS
    'Short-lived, server-only reservations for pending invite resends; not product history.';

ALTER TABLE public.invite_resend_operations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS invite_resend_operations_service_only
    ON public.invite_resend_operations;
CREATE POLICY invite_resend_operations_service_only
    ON public.invite_resend_operations
    FOR ALL
    TO anon, authenticated
    USING (false)
    WITH CHECK (false);

REVOKE ALL ON TABLE public.invite_resend_operations FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reserve_invite_resend_operation(
    actor_id UUID,
    invited_user_id UUID,
    idempotency_key VARCHAR(255)
)
RETURNS TABLE (
    operation_id UUID,
    status TEXT,
    quota_category TEXT,
    retry_after_seconds INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_actor public.profiles%ROWTYPE;
    v_target public.profiles%ROWTYPE;
    v_existing public.invite_resend_operations%ROWTYPE;
    v_active public.invite_resend_operations%ROWTYPE;
    v_ambiguous public.invite_resend_operations%ROWTYPE;
    v_hospital_id UUID;
    v_endpoint VARCHAR(255);
    v_now TIMESTAMPTZ := NOW();
    v_window_start TIMESTAMPTZ;
    v_count BIGINT;
    v_next_release TIMESTAMPTZ;
BEGIN
    IF actor_id IS NULL OR invited_user_id IS NULL OR idempotency_key IS NULL
       OR btrim(idempotency_key) = '' THEN
        RAISE EXCEPTION 'invite_resend_invalid_request';
    END IF;

    -- Lock both profiles in UUID order. This serializes quota decisions for a
    -- target and avoids a manager/target lock-order deadlock.
    PERFORM 1
    FROM public.profiles
    WHERE id IN (actor_id, invited_user_id)
    ORDER BY id
    FOR UPDATE;

    SELECT * INTO v_actor
    FROM public.profiles
    WHERE id = actor_id;

    IF NOT FOUND OR v_actor.deleted_at IS NOT NULL
       OR v_actor.role::TEXT <> 'manager' THEN
        RAISE EXCEPTION 'invite_resend_not_found';
    END IF;

    SELECT * INTO v_target
    FROM public.profiles
    WHERE id = invited_user_id;

    IF NOT FOUND OR v_target.deleted_at IS NOT NULL
       OR v_target.hospital_id <> v_actor.hospital_id THEN
        RAISE EXCEPTION 'invite_resend_not_found';
    END IF;

    v_hospital_id := v_actor.hospital_id;
    v_endpoint := format(
        'POST|/api/admin/users/%s/resend-invite|%s|%s|%s',
        invited_user_id,
        v_hospital_id,
        actor_id,
        invited_user_id
    )::VARCHAR(255);

    -- Replays of an active or completed operation never reserve another unit.
    SELECT operation.* INTO v_existing
    FROM public.invite_resend_operations AS operation
    WHERE operation.idempotency_key = reserve_invite_resend_operation.idempotency_key
      AND operation.endpoint = v_endpoint
      AND operation.status IN ('reserved', 'completed')
    FOR UPDATE;

    IF FOUND THEN
        RETURN QUERY SELECT
            v_existing.id,
            v_existing.status,
            'idempotent'::TEXT,
            0;
        RETURN;
    END IF;

    -- Only one external Auth emission may be in flight for a target. The
    -- profile lock above serializes this check with the reservation insert.
    SELECT operation.* INTO v_active
    FROM public.invite_resend_operations AS operation
    WHERE operation.hospital_id = v_hospital_id
      AND operation.invited_user_id = reserve_invite_resend_operation.invited_user_id
      AND operation.status = 'reserved'
    ORDER BY operation.reserved_at
    LIMIT 1
    FOR UPDATE;

    IF FOUND AND v_active.lease_expires_at <= v_now THEN
        -- A stale reservation without an Auth marker is safe to release in
        -- this transaction. A stale reservation with a marker is terminally
        -- ambiguous and must block every new idempotency key.
        IF v_active.auth_call_started_at IS NULL THEN
            UPDATE public.invite_resend_operations
            SET status = 'released',
                released_at = v_now,
                lease_expires_at = NULL
            WHERE id = v_active.id;
        ELSE
            UPDATE public.invite_resend_operations
            SET status = 'completed',
                completed_at = v_now,
                lease_expires_at = NULL,
                completion_category = 'ambiguous'
            WHERE id = v_active.id;

            RETURN QUERY SELECT
                v_active.id,
                'completed'::TEXT,
                'reconciliation_required'::TEXT,
                0;
            RETURN;
        END IF;
    ELSIF FOUND THEN
        RETURN QUERY SELECT
            v_active.id,
            'reserved'::TEXT,
            'resend_in_progress'::TEXT,
            GREATEST(
                1,
                CEIL(EXTRACT(EPOCH FROM (v_active.lease_expires_at - v_now)))::INTEGER
            );
        RETURN;
    END IF;

    -- An Auth call whose result was not confirmed is terminal for this
    -- target. A new idempotency key must wait for explicit reconciliation.
    SELECT operation.* INTO v_ambiguous
    FROM public.invite_resend_operations AS operation
    WHERE operation.hospital_id = v_hospital_id
      AND operation.invited_user_id = reserve_invite_resend_operation.invited_user_id
      AND operation.status = 'completed'
      AND operation.completion_category = 'ambiguous'
    ORDER BY operation.completed_at DESC
    LIMIT 1;

    IF FOUND THEN
        RETURN QUERY SELECT
            v_ambiguous.id,
            'completed'::TEXT,
            'reconciliation_required'::TEXT,
            0;
        RETURN;
    END IF;

    -- A replay of the same operation must win over a later activation. New
    -- idempotency keys still cannot reserve an already active profile.
    IF v_target.activated_at IS NOT NULL THEN
        RAISE EXCEPTION 'invite_resend_user_already_active';
    END IF;

    v_window_start := v_now - INTERVAL '24 hours';

    -- The target row lock above makes this count-and-insert decision atomic
    -- for all managers sharing the same hospital and invited user.
    SELECT COUNT(*), MIN(release_at)
    INTO v_count, v_next_release
    FROM (
        SELECT operation.completed_at + INTERVAL '24 hours' AS release_at
        FROM public.invite_resend_operations AS operation
        WHERE operation.hospital_id = v_hospital_id
          AND operation.invited_user_id = reserve_invite_resend_operation.invited_user_id
          AND operation.status = 'completed'
          AND operation.completed_at > v_window_start
          AND operation.completed_at <= v_now
        UNION ALL
        SELECT operation.reserved_at + INTERVAL '24 hours' AS release_at
        FROM public.invite_resend_operations AS operation
        WHERE operation.hospital_id = v_hospital_id
          AND operation.invited_user_id = reserve_invite_resend_operation.invited_user_id
          AND operation.status = 'reserved'
          AND operation.reserved_at > v_window_start
          AND operation.reserved_at <= v_now
    ) AS quota_rows;

    IF v_count >= 3 THEN
        RETURN QUERY SELECT
            NULL::UUID,
            'quota_exceeded'::TEXT,
            'quota_exceeded'::TEXT,
            GREATEST(
                1,
                CEIL(EXTRACT(EPOCH FROM (v_next_release - v_now)))::INTEGER
            );
        RETURN;
    END IF;

    INSERT INTO public.invite_resend_operations (
        hospital_id,
        invited_user_id,
        status,
        idempotency_key,
        endpoint,
        reserved_at,
        lease_expires_at
    ) VALUES (
        v_hospital_id,
        invited_user_id,
        'reserved',
        reserve_invite_resend_operation.idempotency_key,
        v_endpoint,
        v_now,
        v_now + INTERVAL '5 minutes'
    )
    RETURNING id INTO operation_id;

    status := 'reserved';
    quota_category := 'reserved';
    retry_after_seconds := 0;
    RETURN NEXT;
END;
$$;

-- This marker is intentionally separate from complete/release. It is the
-- irreversible write immediately before the external Supabase Auth call.
CREATE OR REPLACE FUNCTION public.mark_invite_resend_auth_started(
    p_operation_id UUID
)
RETURNS TABLE (
    operation_id UUID,
    status TEXT,
    auth_started BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_operation public.invite_resend_operations%ROWTYPE;
BEGIN
    IF p_operation_id IS NULL THEN
        RAISE EXCEPTION 'invite_resend_operation_required';
    END IF;

    SELECT * INTO v_operation
    FROM public.invite_resend_operations
    WHERE id = p_operation_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'invite_resend_operation_not_found';
    END IF;

    IF v_operation.status = 'released' THEN
        RAISE EXCEPTION 'invite_resend_invalid_transition';
    END IF;

    IF v_operation.status = 'reserved' THEN
        UPDATE public.invite_resend_operations
        SET auth_call_started_at = COALESCE(auth_call_started_at, NOW())
        WHERE id = v_operation.id;
        v_operation.auth_call_started_at := COALESCE(v_operation.auth_call_started_at, NOW());
    END IF;

    operation_id := v_operation.id;
    status := v_operation.status;
    auth_started := v_operation.auth_call_started_at IS NOT NULL;
    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_invite_resend_operation(
    p_operation_id UUID,
    p_confirmed BOOLEAN
)
RETURNS TABLE (
    operation_id UUID,
    status TEXT,
    completion_category TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_operation public.invite_resend_operations%ROWTYPE;
    v_category TEXT;
BEGIN
    IF p_operation_id IS NULL THEN
        RAISE EXCEPTION 'invite_resend_operation_required';
    END IF;

    SELECT * INTO v_operation
    FROM public.invite_resend_operations
    WHERE id = p_operation_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'invite_resend_operation_not_found';
    END IF;

    IF v_operation.status = 'completed' THEN
        operation_id := v_operation.id;
        status := 'completed';
        completion_category := v_operation.completion_category;
        RETURN NEXT;
        RETURN;
    END IF;

    IF v_operation.status <> 'reserved' THEN
        RAISE EXCEPTION 'invite_resend_invalid_transition';
    END IF;

    IF v_operation.auth_call_started_at IS NULL THEN
        RAISE EXCEPTION 'invite_resend_auth_call_not_started';
    END IF;

    -- A boolean category is enough to distinguish confirmation from an
    -- ambiguous external call; no Auth payload is accepted by this RPC.
    v_category := CASE WHEN COALESCE(p_confirmed, FALSE)
        THEN 'confirmed' ELSE 'ambiguous' END;

    UPDATE public.invite_resend_operations
    SET status = 'completed',
        completed_at = NOW(),
        lease_expires_at = NULL,
        completion_category = v_category
    WHERE id = v_operation.id;

    operation_id := v_operation.id;
    status := 'completed';
    completion_category := v_category;
    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_invite_resend_operation(
    p_operation_id UUID
)
RETURNS TABLE (
    operation_id UUID,
    status TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_operation public.invite_resend_operations%ROWTYPE;
BEGIN
    IF p_operation_id IS NULL THEN
        RAISE EXCEPTION 'invite_resend_operation_required';
    END IF;

    SELECT * INTO v_operation
    FROM public.invite_resend_operations
    WHERE id = p_operation_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'invite_resend_operation_not_found';
    END IF;

    IF v_operation.status = 'released' THEN
        operation_id := v_operation.id;
        status := 'released';
        RETURN NEXT;
        RETURN;
    END IF;

    IF v_operation.status <> 'reserved'
       OR v_operation.auth_call_started_at IS NOT NULL THEN
        RAISE EXCEPTION 'invite_resend_invalid_transition';
    END IF;

    UPDATE public.invite_resend_operations
    SET status = 'released',
        released_at = NOW(),
        lease_expires_at = NULL
    WHERE id = v_operation.id;

    operation_id := v_operation.id;
    status := 'released';
    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_invite_resend_status(
    actor_id UUID,
    invited_user_id UUID,
    idempotency_key VARCHAR(255)
)
RETURNS TABLE (
    operation_id UUID,
    status TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_actor public.profiles%ROWTYPE;
    v_target public.profiles%ROWTYPE;
    v_operation public.invite_resend_operations%ROWTYPE;
    v_endpoint VARCHAR(255);
    v_now TIMESTAMPTZ := NOW();
BEGIN
    IF actor_id IS NULL OR invited_user_id IS NULL OR idempotency_key IS NULL
       OR btrim(idempotency_key) = '' THEN
        RAISE EXCEPTION 'invite_resend_invalid_request';
    END IF;

    SELECT * INTO v_actor
    FROM public.profiles
    WHERE id = actor_id
      AND deleted_at IS NULL
      AND role::TEXT = 'manager';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'invite_resend_not_found';
    END IF;

    SELECT * INTO v_target
    FROM public.profiles
    WHERE id = invited_user_id
      AND deleted_at IS NULL;

    IF NOT FOUND OR v_target.hospital_id <> v_actor.hospital_id THEN
        RAISE EXCEPTION 'invite_resend_not_found';
    END IF;

    v_endpoint := format(
        'POST|/api/admin/users/%s/resend-invite|%s|%s|%s',
        invited_user_id,
        v_actor.hospital_id,
        actor_id,
        invited_user_id
    )::VARCHAR(255);

    SELECT * INTO v_operation
    FROM public.invite_resend_operations
    WHERE idempotency_key = get_invite_resend_status.idempotency_key
      AND endpoint = v_endpoint
    ORDER BY reserved_at DESC
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    -- A manual status read may safely finish an already expired lease. The
    -- persisted Auth marker is the only proof that permits ambiguous
    -- completion; without it the reservation is released for a new key.
    IF v_operation.status = 'reserved'
       AND v_operation.lease_expires_at <= v_now THEN
        IF v_operation.auth_call_started_at IS NULL THEN
            UPDATE public.invite_resend_operations
            SET status = 'released',
                released_at = v_now,
                lease_expires_at = NULL
            WHERE id = v_operation.id;
        ELSE
            UPDATE public.invite_resend_operations
            SET status = 'completed',
                completed_at = v_now,
                lease_expires_at = NULL,
                completion_category = 'ambiguous'
            WHERE id = v_operation.id;

        END IF;

        SELECT * INTO v_operation
        FROM public.invite_resend_operations
        WHERE id = v_operation.id;
    END IF;

    operation_id := v_operation.id;
    status := CASE
        WHEN v_operation.status = 'reserved' THEN 'processing'
        WHEN v_operation.status = 'completed'
             AND v_operation.completion_category = 'ambiguous' THEN 'ambiguous'
        ELSE v_operation.status
    END;
    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.recover_expired_invite_resend_leases()
RETURNS TABLE (
    released_count BIGINT,
    completed_count BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_released BIGINT := 0;
    v_completed BIGINT := 0;
    v_operation public.invite_resend_operations%ROWTYPE;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    WITH expired AS (
        SELECT id
        FROM public.invite_resend_operations
        WHERE status = 'reserved'
          AND lease_expires_at <= v_now
          AND auth_call_started_at IS NULL
        ORDER BY lease_expires_at
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.invite_resend_operations AS operation
    SET status = 'released',
        released_at = v_now,
        lease_expires_at = NULL
    FROM expired
    WHERE operation.id = expired.id;
    GET DIAGNOSTICS v_released = ROW_COUNT;

    FOR v_operation IN
        SELECT operation.*
        FROM public.invite_resend_operations AS operation
        WHERE operation.status = 'reserved'
          AND operation.lease_expires_at <= v_now
          AND operation.auth_call_started_at IS NOT NULL
        ORDER BY operation.lease_expires_at
        FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE public.invite_resend_operations
        SET status = 'completed',
            completed_at = v_now,
            lease_expires_at = NULL,
            completion_category = 'ambiguous'
        WHERE id = v_operation.id;

        v_completed := v_completed + 1;
    END LOOP;

    released_count := v_released;
    completed_count := v_completed;
    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.cleanup_invite_resend_retention()
RETURNS TABLE (
    operations_deleted_count BIGINT,
    idempotency_deleted_count BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_operations_deleted BIGINT := 0;
    -- Kept in the return contract for compatibility with the maintenance task.
    v_idempotency_deleted BIGINT := 0;
BEGIN
    -- Terminal operation rows are operational evidence for exactly 72 hours.
    -- Reserved rows are deliberately excluded, including stale rows whose
    -- lease recovery is contending with this cleanup transaction.
    DELETE FROM public.invite_resend_operations
    WHERE status IN ('completed', 'released')
      AND COALESCE(completed_at, released_at) <= NOW() - INTERVAL '72 hours';
    GET DIAGNOSTICS v_operations_deleted = ROW_COUNT;

    operations_deleted_count := v_operations_deleted;
    idempotency_deleted_count := v_idempotency_deleted;
    RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_invite_resend_operation(UUID, UUID, VARCHAR)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_invite_resend_auth_started(UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_invite_resend_operation(UUID, BOOLEAN)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_invite_resend_operation(UUID)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_invite_resend_status(UUID, UUID, VARCHAR)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recover_expired_invite_resend_leases()
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_invite_resend_retention()
    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reserve_invite_resend_operation(UUID, UUID, VARCHAR)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_invite_resend_auth_started(UUID)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_invite_resend_operation(UUID, BOOLEAN)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.release_invite_resend_operation(UUID)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.get_invite_resend_status(UUID, UUID, VARCHAR)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.recover_expired_invite_resend_leases()
    TO service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_invite_resend_retention()
    TO service_role;
