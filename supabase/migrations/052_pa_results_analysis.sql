-- Authoritative PA analysis support.
-- Raw counters remain in the versioned operational tables. The API assembles
-- the response from current pointers and uses this function only for the
-- pending/fixed T0 state that is evaluated by the temporal domain functions.

CREATE INDEX IF NOT EXISTS pa_operational_entries_analysis_context_idx
    ON public.pa_operational_entries
        (hospital_id, sector_id, insurance_plan_id, competence_month, current_version_id);

CREATE INDEX IF NOT EXISTS pa_operational_entry_versions_analysis_current_idx
    ON public.pa_operational_entry_versions (hospital_id, id, status);

CREATE INDEX IF NOT EXISTS pa_campaign_sector_t0_analysis_context_idx
    ON public.pa_campaign_sector_t0 (hospital_id, campaign_id, sector_id, effective_at);

CREATE OR REPLACE FUNCTION public.get_pa_analysis_t0_state(
    p_campaign_id UUID,
    p_sector_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_hospital_id UUID := public.user_hospital_id();
    v_snapshot public.pa_campaign_sector_t0;
    v_latest RECORD;
BEGIN
    PERFORM set_config('statement_timeout', '30s', true);
    IF v_hospital_id IS NULL OR NOT public.is_manager() THEN
        RAISE EXCEPTION 'pa_manager_required' USING ERRCODE = '42501';
    END IF;

    SELECT *
    INTO v_snapshot
    FROM public.pa_campaign_sector_t0 t0
    WHERE t0.hospital_id = v_hospital_id
      AND t0.campaign_id = p_campaign_id
      AND t0.sector_id = p_sector_id;
    IF FOUND THEN
        RETURN jsonb_build_object(
            'status', 'fixed',
            'pending_reason', NULL,
            'effective_at', v_snapshot.effective_at,
            'fixed_at', v_snapshot.fixed_at,
            'eligible_count', v_snapshot.eligible_count,
            'completed_count', v_snapshot.completed_count,
            'adherence_percentage', v_snapshot.adherence_percentage
        );
    END IF;

    SELECT m.eligible_count, m.completed_count, m.adherence_percentage
    INTO v_latest
    FROM public.get_mandatory_campaign_sector_t0_metrics(
        v_hospital_id, p_campaign_id, p_sector_id
    ) m
    ORDER BY m.effective_at DESC, m.event_id DESC
    LIMIT 1;

    RETURN jsonb_build_object(
        'status', 'pending',
        'pending_reason', CASE
            WHEN COALESCE(v_latest.eligible_count, 0) = 0
                THEN 'no_eligible_doctors'
            ELSE 'completion_below_threshold'
        END,
        'effective_at', NULL,
        'fixed_at', NULL,
        'eligible_count', COALESCE(v_latest.eligible_count, 0),
        'completed_count', COALESCE(v_latest.completed_count, 0),
        'adherence_percentage', v_latest.adherence_percentage
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_pa_analysis_t0_state(UUID, UUID)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pa_analysis_t0_state(UUID, UUID)
    TO authenticated;

COMMENT ON FUNCTION public.get_pa_analysis_t0_state(UUID, UUID)
IS 'Returns the tenant-scoped immutable T0 snapshot or current pending metrics for PA analysis.';
