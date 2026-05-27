-- Prevent direct authenticated clients from changing tenant/privilege fields
-- on their own profile through the public Supabase client.
--
-- Backend admin routes use the service-role client after server-side tenancy
-- checks; service-role requests do not carry auth.uid(), so they remain able
-- to perform trusted role/focal-point changes.

CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF (SELECT auth.uid()) IS NOT NULL THEN
        IF NEW.role IS DISTINCT FROM OLD.role
           OR NEW.hospital_id IS DISTINCT FROM OLD.hospital_id
           OR NEW.is_focal_point IS DISTINCT FROM OLD.is_focal_point
           OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
            RAISE EXCEPTION 'Profile privilege fields must use the admin API'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_manager_role_change_trigger ON public.profiles;
DROP TRIGGER IF EXISTS prevent_profile_privilege_change_trigger ON public.profiles;

CREATE TRIGGER prevent_profile_privilege_change_trigger
BEFORE UPDATE OF role, hospital_id, is_focal_point, deleted_at
ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.prevent_profile_privilege_change();

-- Keep the old function name as a compatibility wrapper for any external
-- references, but the active trigger uses prevent_profile_privilege_change().
CREATE OR REPLACE FUNCTION public.prevent_manager_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF (SELECT auth.uid()) IS NOT NULL THEN
        IF NEW.role IS DISTINCT FROM OLD.role
           OR NEW.hospital_id IS DISTINCT FROM OLD.hospital_id
           OR NEW.is_focal_point IS DISTINCT FROM OLD.is_focal_point
           OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
            RAISE EXCEPTION 'Profile privilege fields must use the admin API'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
