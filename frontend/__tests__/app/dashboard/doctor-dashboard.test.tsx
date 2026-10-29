import { render, screen } from '@testing-library/react';
import DashboardPage from '@/app/dashboard/page';
import { lessonApi, testAttemptApi } from '@/lib/api';
import type { TestAttempt } from '@/types';

jest.mock('@/components/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/components/doctor-home', () => ({
  DoctorHomeBlocks: () => null,
}));

jest.mock('@/components/DossieCard', () => ({
  DossieCard: () => null,
}));

// Same object on every render, like the real auth state; a new object per
// render would re-run the page effect and fetch twice.
const mockUser = { role: 'doctor', email: 'medico@hospital.com', hospital_name: 'Hospital Teste' };

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

jest.mock('@/lib/api', () => ({
  lessonApi: { getAll: jest.fn() },
  testAttemptApi: { getMine: jest.fn(), getByLesson: jest.fn() },
}));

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

const lessons = [{ id: 'l1' }, { id: 'l2' }, { id: 'l3' }];

describe('Home do médico (OSLO-36)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(lessonApi.getAll).mockResolvedValue(lessons as never);
  });

  it('busca as tentativas em uma única chamada, nunca aula por aula', async () => {
    jest.mocked(testAttemptApi.getMine).mockResolvedValue([
      attempt('l1', 'post', 90, 1),
      attempt('l1', 'post', 70, 2),
      attempt('l2', 'post', 80),
      attempt('l3', 'pre', 50),
    ]);

    render(<DashboardPage />);

    expect(await screen.findByText('2/3 módulos concluídos · 1/5 selos')).toBeInTheDocument();
    expect(screen.getByText('67')).toBeInTheDocument();
    expect(lessonApi.getAll).toHaveBeenCalledTimes(1);
    expect(testAttemptApi.getMine).toHaveBeenCalledTimes(1);
    expect(testAttemptApi.getByLesson).not.toHaveBeenCalled();
  });

  it('se a busca de tentativas falhar, mostra a home sem progresso, como antes', async () => {
    jest.mocked(testAttemptApi.getMine).mockRejectedValue(new Error('network'));

    render(<DashboardPage />);

    expect(await screen.findByText('0/3 módulos concluídos · 0/5 selos')).toBeInTheDocument();
    expect(testAttemptApi.getByLesson).not.toHaveBeenCalled();
  });
});
