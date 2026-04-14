-- Migration: Add Missing Foreign Key Indexes
-- Description: Add indexes for FK columns flagged by Supabase performance advisors
-- Date: 2026-04-14

-- ============================================================================
-- SCHEDULES TABLE
-- ============================================================================

-- schedules_created_by_fkey — used in JOINs when querying who created a schedule
CREATE INDEX IF NOT EXISTS idx_schedules_created_by
ON schedules(created_by);

COMMENT ON INDEX idx_schedules_created_by IS
'Covers schedules_created_by_fkey; optimizes JOINs on profiles for schedule creator';

-- ============================================================================
-- SHIFT_SWAP_REQUESTS TABLE
-- ============================================================================

-- shift_swap_requests_hospital_id_fkey — used in all hospital-scoped swap queries
CREATE INDEX IF NOT EXISTS idx_shift_swap_requests_hospital_id
ON shift_swap_requests(hospital_id);

COMMENT ON INDEX idx_shift_swap_requests_hospital_id IS
'Covers shift_swap_requests_hospital_id_fkey; optimizes swap listing filtered by hospital';

-- ============================================================================
-- ANALYZE
-- ============================================================================

ANALYZE schedules;
ANALYZE shift_swap_requests;
