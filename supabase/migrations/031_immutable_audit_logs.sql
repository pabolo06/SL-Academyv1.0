-- S0.2: Immutable Audit Logs with HMAC signatures
-- Separate from the basic audit_logs table (004_audit_logs.sql)

CREATE TABLE audit_logs_immutable (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type VARCHAR(50) NOT NULL,
    actor_id UUID NOT NULL,
    hospital_id UUID NOT NULL,
    resource_type VARCHAR(50),
    resource_id UUID,
    old_value JSONB,
    new_value JSONB,
    ip_address VARCHAR(45),
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    signature VARCHAR(64) NOT NULL
);

ALTER TABLE audit_logs_immutable ENABLE ROW LEVEL SECURITY;

-- Managers view their hospital's logs
CREATE POLICY "managers_view_audit" ON audit_logs_immutable
  FOR SELECT USING (hospital_id = public.user_hospital_id() AND public.is_manager());

-- No INSERT policy: service_role bypasses RLS automatically.
-- Anon/authenticated roles must NOT be able to insert forged entries.

-- Prevent deletes via trigger (immutability enforcement)
CREATE OR REPLACE FUNCTION prevent_audit_delete() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are immutable';
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION public.prevent_audit_delete()
  SET search_path = public, pg_catalog;

CREATE TRIGGER audit_immutable_trigger
  BEFORE DELETE ON audit_logs_immutable
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_delete();

CREATE INDEX idx_audit_imm_hospital ON audit_logs_immutable(hospital_id, created_at DESC);
CREATE INDEX idx_audit_imm_actor ON audit_logs_immutable(actor_id);
