-- S0.8: Idempotency Logs table
-- Prevents duplicate execution of state-changing operations (e.g. swap approvals)

CREATE TABLE idempotency_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key VARCHAR(255) NOT NULL,
    endpoint VARCHAR(255) NOT NULL,
    response JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(idempotency_key, endpoint)
);

CREATE INDEX idx_idempotency_key ON idempotency_logs(idempotency_key);

ALTER TABLE idempotency_logs ENABLE ROW LEVEL SECURITY;

-- Only service role (backend service key) can access this table
CREATE POLICY "service_only" ON idempotency_logs
  FOR ALL USING (false) WITH CHECK (false);
