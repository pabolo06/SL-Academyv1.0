import type { Lesson, TestAttempt } from '@/types';

export interface LessonProgress {
  completed: number;
  total: number;
  pct: number;
  avgScore: number;
}

/**
 * Dossiê numbers from the lesson list and the doctor's own attempts.
 *
 * Same rules the dashboard used when it fetched attempts lesson by lesson: a
 * lesson counts as completed once it has a post-test attempt, and the average
 * covers every post-test attempt of the listed lessons. Attempts are walked
 * lesson by lesson, in list order, so the average is summed in the same order
 * as before and lands on the same side of the 70/85 thresholds.
 */
export function computeLessonProgress(
  lessons: Pick<Lesson, 'id'>[],
  attempts: TestAttempt[],
): LessonProgress {
  const byLesson = new Map<string, TestAttempt[]>();
  for (const attempt of attempts) {
    const list = byLesson.get(attempt.lesson_id);
    if (list) list.push(attempt);
    else byLesson.set(attempt.lesson_id, [attempt]);
  }

  const attemptsPerLesson = lessons.map((l) => byLesson.get(l.id) ?? []);
  const postTests = attemptsPerLesson.flat().filter((a) => a.type === 'post');
  const completed = attemptsPerLesson.filter((list) =>
    list.some((a) => a.type === 'post')
  ).length;

  const avgScore =
    postTests.length > 0
      ? postTests.reduce((s, a) => s + a.score, 0) / postTests.length
      : 0;

  const pct = lessons.length > 0 ? Math.round((completed / lessons.length) * 100) : 0;

  return { completed, total: lessons.length, pct, avgScore };
}
