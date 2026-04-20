-- Migration 019: lesson_feedbacks table
-- Stores doctor ratings and optional comments per lesson.

CREATE TABLE public.lesson_feedbacks (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lesson_id    UUID NOT NULL REFERENCES public.lessons(id) ON DELETE CASCADE,
    user_id      UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    rating       INT  NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment      TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (lesson_id, user_id)  -- one feedback per user per lesson
);

CREATE INDEX idx_lesson_feedbacks_lesson ON public.lesson_feedbacks(lesson_id);
CREATE INDEX idx_lesson_feedbacks_user   ON public.lesson_feedbacks(user_id);

ALTER TABLE public.lesson_feedbacks ENABLE ROW LEVEL SECURITY;

-- Authenticated users can insert their own feedback
CREATE POLICY "lesson_feedbacks_insert_own"
ON public.lesson_feedbacks FOR INSERT
TO authenticated
WITH CHECK (user_id = auth.uid());

-- Users can select only their own feedback
CREATE POLICY "lesson_feedbacks_select_own"
ON public.lesson_feedbacks FOR SELECT
TO authenticated
USING (user_id = auth.uid());

-- Managers can read all feedbacks for their hospital's lessons
CREATE POLICY "lesson_feedbacks_select_managers"
ON public.lesson_feedbacks FOR SELECT
TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND role = 'manager' AND deleted_at IS NULL
    )
);
