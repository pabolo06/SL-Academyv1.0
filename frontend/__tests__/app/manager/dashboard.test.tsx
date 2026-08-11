import ManagerDashboardPage from '@/app/manager/dashboard/page';

const mockRedirect = jest.fn();

jest.mock('next/navigation', () => ({
  redirect: (path: string) => mockRedirect(path),
}));

describe('ManagerDashboardPage', () => {
  it('redireciona para o cockpit sem renderizar o dashboard financeiro', () => {
    ManagerDashboardPage();

    expect(mockRedirect).toHaveBeenCalledWith('/manager/cockpit');
  });
});
