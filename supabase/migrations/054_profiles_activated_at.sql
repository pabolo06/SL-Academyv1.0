ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ;

UPDATE public.profiles AS profile
SET activated_at = auth_user.last_sign_in_at
FROM auth.users AS auth_user
WHERE profile.id = auth_user.id
  AND profile.activated_at IS NULL
  AND auth_user.last_sign_in_at IS NOT NULL;

COMMENT ON COLUMN public.profiles.activated_at IS
    'First successful password login after account activation.';
