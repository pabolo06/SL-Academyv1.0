-- Schema compatibility fixes between the application contract and the
-- historical database shape.
--
-- The app/frontend contract uses lessons.position, while the original schema
-- created lessons."order". Keep both columns synchronized to avoid breaking
-- older data or ad-hoc queries that still reference "order".

ALTER TABLE public.lessons
  ADD COLUMN IF NOT EXISTS position INTEGER;

UPDATE public.lessons
SET position = "order"
WHERE position IS NULL;

ALTER TABLE public.lessons
  ALTER COLUMN position SET NOT NULL;

ALTER TABLE public.lessons
  DROP CONSTRAINT IF EXISTS lessons_position_non_negative;

ALTER TABLE public.lessons
  ADD CONSTRAINT lessons_position_non_negative CHECK (position >= 0);

CREATE OR REPLACE FUNCTION public.sync_lesson_position_order()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.position IS NULL AND NEW."order" IS NOT NULL THEN
    NEW.position := NEW."order";
  ELSIF NEW.position IS NOT NULL THEN
    NEW."order" := NEW.position;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql
SET search_path = public;

DROP TRIGGER IF EXISTS sync_lesson_position_order_trigger ON public.lessons;

CREATE TRIGGER sync_lesson_position_order_trigger
  BEFORE INSERT OR UPDATE OF position, "order"
  ON public.lessons
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_lesson_position_order();

CREATE INDEX IF NOT EXISTS idx_lessons_track_position
  ON public.lessons(track_id, position ASC)
  WHERE deleted_at IS NULL;

COMMENT ON COLUMN public.lessons.position IS
  'Ordering within track used by the application contract. Kept in sync with legacy lessons."order".';

-- The API and generated frontend types expose these answer metadata fields,
-- but the original doubts table did not create them.

ALTER TABLE public.doubts
  ADD COLUMN IF NOT EXISTS answered_by_name TEXT,
  ADD COLUMN IF NOT EXISTS answered_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_doubts_answered_at
  ON public.doubts(answered_at DESC)
  WHERE answered_at IS NOT NULL AND deleted_at IS NULL;
