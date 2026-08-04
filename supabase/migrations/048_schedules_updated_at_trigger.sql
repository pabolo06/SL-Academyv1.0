-- Restaura o trigger de updated_at em schedules.
--
-- A 009_schedules.sql declarou update_schedules_updated_at() + o trigger
-- schedules_update_timestamp, mas eles nunca chegaram ao banco: a tabela
-- schedules existe com updated_at DEFAULT now(), porém a coluna nunca é
-- atualizada em UPDATE. Esta migration reaplica só a parte faltante, de
-- forma idempotente, já com o hardening de search_path adotado na 047.

CREATE OR REPLACE FUNCTION public.update_schedules_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS schedules_update_timestamp ON public.schedules;

CREATE TRIGGER schedules_update_timestamp
  BEFORE UPDATE ON public.schedules
  FOR EACH ROW
  EXECUTE FUNCTION public.update_schedules_updated_at();

COMMENT ON FUNCTION public.update_schedules_updated_at() IS
  'Mantém schedules.updated_at em sincronia a cada UPDATE. Reaplicado na 048 por não ter sido criado pela 009.';
