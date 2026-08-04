-- Security persistence foundation.
-- Extends the already-applied session_revocations baseline without rewriting
-- legacy rows or introducing a foreign key to auth.users.

ALTER TABLE public.session_revocations
    ADD COLUMN session_id TEXT DEFAULT NULL,
    ADD COLUMN jti TEXT DEFAULT NULL,
    ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- idx_revocations_user from 032_session_revocations.sql already covers
-- (user_id, revoked_at DESC). Add only the two identifier access paths.
CREATE INDEX idx_revocations_user_session
    ON public.session_revocations (user_id, session_id);

CREATE INDEX idx_revocations_user_jti
    ON public.session_revocations (user_id, jti);

-- Keep revocation records inaccessible to client roles. service_role bypasses
-- RLS and is the only role used by the trusted backend for these operations.
DROP POLICY IF EXISTS "service_only" ON public.session_revocations;

CREATE POLICY "session_revocations_service_only"
    ON public.session_revocations
    FOR ALL
    TO anon, authenticated
    USING (false)
    WITH CHECK (false);

REVOKE ALL ON public.session_revocations FROM anon, authenticated;
GRANT SELECT, INSERT ON public.session_revocations TO service_role;

CREATE TABLE public.account_deletion_operations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_error_code TEXT DEFAULT NULL
);

-- failed remains non-terminal so reconciliation/retry cannot create a second
-- concurrent saga for the same logical user.
CREATE UNIQUE INDEX account_deletion_operations_active_user_idx
    ON public.account_deletion_operations (user_id)
    WHERE status IN ('pending', 'processing', 'failed');

ALTER TABLE public.account_deletion_operations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "account_deletion_operations_service_only"
    ON public.account_deletion_operations
    FOR ALL
    TO anon, authenticated
    USING (false)
    WITH CHECK (false);

REVOKE ALL ON public.account_deletion_operations FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.account_deletion_operations TO service_role;
