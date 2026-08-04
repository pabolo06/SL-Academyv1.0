import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider, useAuthContext } from '@/lib/contexts/AuthContext';
import { useRefreshSession } from '@/lib/hooks/useAuth';
import { ApiError } from '@/lib/api/client';
import { getCurrentUser, refreshSession } from '@/lib/auth';

jest.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}));

jest.mock('@/lib/auth', () => ({
  getCurrentUser: jest.fn(),
  logout: jest.fn(),
  refreshSession: jest.fn(),
}));

function RefreshHarness() {
  const { user, sessionUnavailable } = useAuthContext();
  const { refresh } = useRefreshSession();

  return (
    <>
      <span data-testid="user-id">{user?.id ?? 'signed-out'}</span>
      <span data-testid="session-state">{sessionUnavailable ? 'unavailable' : 'available'}</span>
      <button type="button" onClick={() => void refresh().catch(() => undefined)}>Refresh</button>
    </>
  );
}

describe('useRefreshSession', () => {
  it('preserves the hydrated user and marks the session unavailable on 503', async () => {
    jest.mocked(getCurrentUser).mockResolvedValue({
      id: 'doctor-1',
      email: 'doctor@example.com',
      role: 'doctor',
      hospital_id: 'hospital-1',
    });
    jest.mocked(refreshSession).mockRejectedValue(new ApiError(503, 'Unavailable'));

    render(
      <AuthProvider>
        <RefreshHarness />
      </AuthProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('user-id')).toHaveTextContent('doctor-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => expect(screen.getByTestId('session-state')).toHaveTextContent('unavailable'));
    expect(screen.getByTestId('user-id')).toHaveTextContent('doctor-1');
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });
});
