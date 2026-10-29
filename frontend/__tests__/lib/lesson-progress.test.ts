import { computeLessonProgress } from '@/lib/lesson-progress';
import type { TestAttempt } from '@/types';

function attempt(lessonId: string, type: 'pre' | 'post', score: number, n = 0): TestAttempt {
  return {
    id: `a-${lessonId}-${type}-${n}`,
    profile_id: 'doctor-1',
    lesson_id: lessonId,
    type,
    score,
    answers: {},
    created_at: '2026-10-01T00:00:00Z',
  };
}

// The dashboard before OSLO-36: one /lessons/{id}/attempts request per lesson.
function legacyProgress(lessons: { id: string }[], attempts: TestAttempt[]) {
  const attemptResults = lessons.map((l) => attempts.filter((a) => a.lesson_id === l.id));
  const allAttempts = attemptResults.flat();
  const postTests = allAttempts.filter((a) => a.type === 'post');
  const completed = attemptResults.filter((list) => list.some((a) => a.type === 'post')).length;
  const avgScore =
    postTests.length > 0 ? postTests.reduce((s, a) => s + a.score, 0) / postTests.length : 0;
  const pct = lessons.length > 0 ? Math.round((completed / lessons.length) * 100) : 0;
  return { completed, total: lessons.length, pct, avgScore };
}

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('computeLessonProgress', () => {
  it('conta como concluída a aula com pelo menos uma pós-prova', () => {
    const lessons = [{ id: 'l1' }, { id: 'l2' }, { id: 'l3' }];
    const attempts = [
      attempt('l1', 'post', 90, 1),
      attempt('l1', 'post', 70, 2),
      attempt('l2', 'pre', 40),
      attempt('l2', 'post', 80),
      attempt('l3', 'pre', 50),
    ];

    expect(computeLessonProgress(lessons, attempts)).toEqual({
      completed: 2,
      total: 3,
      pct: 67,
      avgScore: 80,
    });
  });

  it('ignora tentativas de aulas que não estão na lista', () => {
    const lessons = [{ id: 'l1' }];
    const attempts = [attempt('l1', 'post', 100), attempt('apagada', 'post', 0)];

    expect(computeLessonProgress(lessons, attempts)).toEqual({
      completed: 1,
      total: 1,
      pct: 100,
      avgScore: 100,
    });
  });

  it('sem aulas devolve zeros', () => {
    expect(computeLessonProgress([], [attempt('l1', 'post', 90)])).toEqual({
      completed: 0,
      total: 0,
      pct: 0,
      avgScore: 0,
    });
  });

  it('dá exatamente os mesmos números do cálculo antigo, aula por aula', () => {
    const random = mulberry32(36);
    const denominators = [3, 6, 7, 9];
    let scenariosWhereSumOrderMatters = 0;

    for (let scenario = 0; scenario < 500; scenario++) {
      const lessonCount = Math.floor(random() * 9);
      const lessons = Array.from({ length: lessonCount }, (_, i) => ({ id: `l${i}` }));
      const ids = [...lessons.map((l) => l.id), 'fora-da-lista'];

      const attempts: TestAttempt[] = [];
      const attemptCount = Math.floor(random() * 25);
      for (let n = 0; n < attemptCount; n++) {
        const d = denominators[Math.floor(random() * denominators.length)];
        const score = (Math.floor(random() * (d + 1)) / d) * 100;
        const lessonId = ids[Math.floor(random() * ids.length)];
        attempts.push(attempt(lessonId, random() < 0.6 ? 'post' : 'pre', score, n));
      }

      const expected = legacyProgress(lessons, attempts);
      expect(computeLessonProgress(lessons, attempts)).toEqual(expected);

      const listed = new Set(lessons.map((l) => l.id));
      const posts = attempts.filter((a) => a.type === 'post' && listed.has(a.lesson_id));
      const naiveAvg =
        posts.length > 0 ? posts.reduce((s, a) => s + a.score, 0) / posts.length : 0;
      if (naiveAvg !== expected.avgScore) scenariosWhereSumOrderMatters++;
    }

    // Guards the test itself: summing in arrival order would have broken it.
    expect(scenariosWhereSumOrderMatters).toBeGreaterThan(0);
  });
});
