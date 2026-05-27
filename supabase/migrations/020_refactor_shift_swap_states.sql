-- Sprint 1 Refactor: Máquina de estados granular para trocas de plantão
-- Substitui o ENUM swap_status (3 estados) pelo shift_swap_status (6 estados)
-- e adiciona coluna de metadados de auto-aprovação.

-- ── 1. Novo ENUM com 6 estados ────────────────────────────────────────────────

CREATE TYPE shift_swap_status AS ENUM (
    'PENDING_PEER',      -- aguardando aceite do médico alvo (fluxo peer-to-peer)
    'PENDING_MANAGER',   -- aguardando aprovação do gestor
    'APPROVED_MANUAL',   -- aprovado manualmente pelo gestor
    'APPROVED_AUTO',     -- auto-aprovado por mérito Elite
    'REJECTED',          -- rejeitado pelo gestor
    'CANCELLED'          -- cancelado pelo solicitante
);

-- ── 2. Adicionar novas colunas ─────────────────────────────────────────────────

ALTER TABLE shift_swap_requests
    ADD COLUMN IF NOT EXISTS auto_approved_reason JSONB,
    ADD COLUMN IF NOT EXISTS status_new shift_swap_status;

-- ── 3. Migrar dados existentes ─────────────────────────────────────────────────

UPDATE shift_swap_requests
SET status_new = CASE status::text
    WHEN 'pending'  THEN 'PENDING_MANAGER'::shift_swap_status
    WHEN 'approved' THEN 'APPROVED_MANUAL'::shift_swap_status
    WHEN 'rejected' THEN 'REJECTED'::shift_swap_status
    ELSE 'PENDING_MANAGER'::shift_swap_status
END;

-- ── 4. Remover coluna antiga e renomear nova ──────────────────────────────────

DROP POLICY IF EXISTS "Requester can withdraw pending requests" ON shift_swap_requests;

ALTER TABLE shift_swap_requests DROP COLUMN status;
ALTER TABLE shift_swap_requests RENAME COLUMN status_new TO status;
ALTER TABLE shift_swap_requests ALTER COLUMN status SET NOT NULL;
ALTER TABLE shift_swap_requests ALTER COLUMN status SET DEFAULT 'PENDING_MANAGER';

-- ── 5. Remover ENUM antigo ────────────────────────────────────────────────────

DROP TYPE swap_status;

-- ── 6. Atualizar políticas RLS para novo ENUM ─────────────────────────────────

-- A policy de DELETE usava status = 'pending' (texto); recriar com novo enum
DROP POLICY IF EXISTS "Requester can withdraw pending requests" ON shift_swap_requests;

CREATE POLICY "Requester can withdraw pending requests"
  ON shift_swap_requests FOR DELETE
  USING (
    requester_id = auth.uid()
    AND status IN ('PENDING_PEER'::shift_swap_status, 'PENDING_MANAGER'::shift_swap_status)
  );

-- Policy de UPDATE para managers aprovarem/rejeitarem
DROP POLICY IF EXISTS "Managers can review swap requests" ON shift_swap_requests;

CREATE POLICY "Managers can review swap requests"
  ON shift_swap_requests FOR UPDATE
  USING (
    hospital_id = public.user_hospital_id()
    AND public.is_manager()
  );

-- Policy de UPDATE para médicos cancelarem suas próprias solicitações pendentes
-- (o backend faz UPDATE para CANCELLED em vez de DELETE)
DROP POLICY IF EXISTS "Requester can cancel own pending requests" ON shift_swap_requests;

CREATE POLICY "Requester can cancel own pending requests"
  ON shift_swap_requests FOR UPDATE
  USING (
    requester_id = auth.uid()
    AND hospital_id = public.user_hospital_id()
    AND status IN ('PENDING_PEER'::shift_swap_status, 'PENDING_MANAGER'::shift_swap_status)
  )
  WITH CHECK (
    status = 'CANCELLED'::shift_swap_status
  );

-- ── 7. Índice para consultas por status ───────────────────────────────────────

DROP INDEX IF EXISTS idx_swap_requests_hospital;
CREATE INDEX idx_swap_requests_hospital ON shift_swap_requests(hospital_id, status);

-- ── 8. Comentários atualizados ────────────────────────────────────────────────

COMMENT ON COLUMN shift_swap_requests.status IS
  'Máquina de estados: PENDING_PEER→PENDING_MANAGER→APPROVED_MANUAL|APPROVED_AUTO|REJECTED|CANCELLED';

COMMENT ON COLUMN shift_swap_requests.auto_approved_reason IS
  'Metadados de auto-aprovação Elite: {avg_score, completion_pct, validated_at}. Nulo se aprovação foi manual.';
