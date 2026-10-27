import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { useAuth } from '@/lib/hooks/useAuth';

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: jest.fn(),
}));

jest.mock('@/components/Sidebar', () => ({
  ...jest.requireActual('@/components/Sidebar'),
  Sidebar: () => <div data-testid="sidebar" />,
}));

jest.mock('@/components/Header', () => ({
  Header: () => <div data-testid="header" />,
}));

jest.mock('@/components/ProtectedRoute', () => ({
  ProtectedRoute: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

jest.mock('@/components/MobileDrawer', () => ({
  __esModule: true,
  default: () => <div data-testid="mobile-drawer" />,
}));

jest.mock('@/components/SystemHealthBanner', () => ({
  SystemHealthBanner: () => <div data-testid="system-health" />,
}));

jest.mock('@/components/AIAssistantButton', () => ({
  __esModule: true,
  default: () => <div data-testid="manager-ai-assistant" />,
}));

const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;

const doctor = {
  id: 'doctor-1',
  email: 'medico@hospital.com',
  role: 'doctor' as const,
  hospital_id: 'hospital-1',
};

const manager = {
  id: 'manager-1',
  email: 'gestor@hospital.com',
  role: 'manager' as const,
  hospital_id: 'hospital-1',
};

describe('DashboardLayout — acesso visual por papel', () => {
  it('não renderiza assistência de IA nem banner gerencial para médico', () => {
    mockUseAuth.mockReturnValue({
      user: doctor,
      loading: false,
      initializing: false,
      error: null,
      logout: jest.fn(),
      isManager: false,
      isDoctor: true,
      isAuthenticated: true,
      updateDisplayName: jest.fn(),
      refresh: jest.fn(),
    });

    render(
      <DashboardLayout requiredRole="doctor">
        <div>Conteúdo médico</div>
      </DashboardLayout>
    );

    expect(screen.getByText('Conteúdo médico')).toBeInTheDocument();
    expect(screen.queryByTestId('manager-ai-assistant')).not.toBeInTheDocument();
    expect(screen.queryByTestId('system-health')).not.toBeInTheDocument();
  });

  it('renderiza assistência de IA para gestor sem o alerta de worker', () => {
    mockUseAuth.mockReturnValue({
      user: manager,
      loading: false,
      initializing: false,
      error: null,
      logout: jest.fn(),
      isManager: true,
      isDoctor: false,
      isAuthenticated: true,
      updateDisplayName: jest.fn(),
      refresh: jest.fn(),
    });

    render(
      <DashboardLayout requiredRole="manager">
        <div>Conteúdo gerencial</div>
      </DashboardLayout>
    );

    expect(screen.getByTestId('manager-ai-assistant')).toBeInTheDocument();
    expect(screen.getByText('Conteúdo gerencial')).toBeInTheDocument();
    expect(screen.queryByTestId('system-health')).not.toBeInTheDocument();
  });
});
