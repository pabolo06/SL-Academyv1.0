-- Aggregate manager-facing campaign counters without returning assignment rows.
CREATE INDEX IF NOT EXISTS mandatory_campaign_assignments_campaign_scope_idx
    ON public.mandatory_campaign_assignments (hospital_id, campaign_id, exited_scope_at, doctor_id);

CREATE OR REPLACE FUNCTION public.get_mandatory_campaign_assignment_summary(
    p_campaign_id UUID,
    p_hospital_id UUID
)
RETURNS TABLE (
    current_count BIGINT,
    completed_count BIGINT,
    pending_count BIGINT,
    exited_count BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    WITH campaign_data AS (
        SELECT c.id, c.track_id
        FROM public.mandatory_track_campaigns c
        WHERE c.id = p_campaign_id
          AND c.hospital_id = p_hospital_id
    ),
    campaign_lessons AS (
        SELECT l.id
        FROM public.lessons l
        JOIN campaign_data c ON c.track_id = l.track_id
        WHERE l.deleted_at IS NULL
    ),
    assignment_counts AS (
        SELECT
            COUNT(*) FILTER (WHERE a.exited_scope_at IS NULL) AS current_count,
            COUNT(*) FILTER (WHERE a.exited_scope_at IS NOT NULL) AS exited_count
        FROM public.mandatory_campaign_assignments a
        JOIN campaign_data c ON c.id = a.campaign_id
        WHERE a.hospital_id = p_hospital_id
    ),
    completed_doctors AS (
        SELECT a.doctor_id
        FROM public.mandatory_campaign_assignments a
        JOIN campaign_data c ON c.id = a.campaign_id
        WHERE a.hospital_id = p_hospital_id
        GROUP BY a.doctor_id
        HAVING EXISTS (
            SELECT 1
            FROM campaign_lessons
        )
        AND NOT EXISTS (
            SELECT 1
            FROM campaign_lessons l
            WHERE NOT EXISTS (
                SELECT 1
                FROM public.lesson_completions lc
                WHERE lc.hospital_id = p_hospital_id
                  AND lc.doctor_id = a.doctor_id
                  AND lc.lesson_id = l.id
            )
        )
    ),
    completed_counts AS (
        SELECT
            COUNT(*) AS completed_count,
            COUNT(*) FILTER (
                WHERE EXISTS (
                    SELECT 1
                    FROM public.mandatory_campaign_assignments a
                    JOIN campaign_data c ON c.id = a.campaign_id
                    WHERE a.hospital_id = p_hospital_id
                      AND a.exited_scope_at IS NULL
                      AND a.doctor_id = completed_doctors.doctor_id
                )
            ) AS current_completed_count
        FROM completed_doctors
    )
    SELECT
        assignment_counts.current_count,
        completed_counts.completed_count,
        GREATEST(
            assignment_counts.current_count - completed_counts.current_completed_count,
            0
        ) AS pending_count,
        assignment_counts.exited_count
    FROM assignment_counts
    CROSS JOIN completed_counts;
$$;

REVOKE EXECUTE ON FUNCTION public.get_mandatory_campaign_assignment_summary(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_mandatory_campaign_assignment_summary(UUID, UUID) TO service_role;
