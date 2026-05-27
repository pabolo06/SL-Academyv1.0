-- Defense-in-depth for role changes and swap update tenancy.

DROP POLICY IF EXISTS "shift_swap_requests_update" ON public.shift_swap_requests;
CREATE POLICY "shift_swap_requests_update"
ON public.shift_swap_requests
FOR UPDATE
TO authenticated
USING (
    (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    )
    OR (
        requester_id = (SELECT auth.uid())
        AND hospital_id = (SELECT public.user_hospital_id())
        AND status IN (
            'PENDING_PEER'::public.shift_swap_status,
            'PENDING_MANAGER'::public.shift_swap_status
        )
    )
)
WITH CHECK (
    (
        hospital_id = (SELECT public.user_hospital_id())
        AND (SELECT public.is_manager())
    )
    OR (
        requester_id = (SELECT auth.uid())
        AND hospital_id = (SELECT public.user_hospital_id())
        AND status = 'CANCELLED'::public.shift_swap_status
    )
);

CREATE OR REPLACE FUNCTION public.prevent_manager_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Direct authenticated clients must not change roles through RLS. Role
    -- changes go through trusted backend admin endpoints using service role.
    IF NEW.role IS DISTINCT FROM OLD.role
       AND (SELECT auth.uid()) IS NOT NULL THEN
        RAISE EXCEPTION 'Role changes must use the admin API'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;
