-- Persist the local timezone used by operational date and shift decisions.
ALTER TABLE public.hospitals
    ADD COLUMN IF NOT EXISTS timezone TEXT;

UPDATE public.hospitals
SET timezone = 'America/Sao_Paulo'
WHERE timezone IS NULL OR btrim(timezone) = '';

ALTER TABLE public.hospitals
    ALTER COLUMN timezone SET DEFAULT 'America/Sao_Paulo',
    ALTER COLUMN timezone SET NOT NULL;
