-- S0.4: Session Revocation table
-- Used to immediately invalidate sessions when a user's role changes

CREATE TABLE session_revocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reason TEXT
);

CREATE INDEX idx_revocations_user ON session_revocations(user_id, revoked_at DESC);

ALTER TABLE session_revocations ENABLE ROW LEVEL SECURITY;

-- Only service role (backend service key) can access this table
CREATE POLICY "service_only" ON session_revocations
  FOR ALL USING (false) WITH CHECK (false);
