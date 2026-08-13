import { render, waitFor } from '@testing-library/react';
import { Header } from '@/components/Header';
import { doubtApi } from '@/lib/api';
import { useAuth } from '@/lib/hooks/useAuth';

jest.mock('next/navigation', () => ({
  usePathname: () => '/manager/dashboard',
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: jest.fn(),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({ theme: 'light', toggle: jest.fn() }),
}));

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    doubtApi: {
      ...actual.doubtApi,
      getAll: jest.fn(),
    },
  };
});

jest.mock('@/components/DeleteAccountDialog', () => ({
  DeleteAccountDialog: () => null,
}));

const mockedUseAuth = jest.mocked(useAuth);
const mockedDoubtApi = jest.mocked(doubtApi);

describe('Header notifications', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn();
    mockedDoubtApi.getAll.mockResolvedValue([]);
    mockedUseAuth.mockReturnValue({
      user: {
        id: 'manager-1',
        email: 'manager@example.test',
        role: 'manager',
        hospital_id: 'hospital-1',
      },
      logout: jest.fn(),
      updateDisplayName: jest.fn(),
    } as never);
  });

  it('loads pending doubts through the configured API client', async () => {
    render(<Header />);

    await waitFor(() => {
      expect(mockedDoubtApi.getAll).toHaveBeenCalledWith('pending');
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
