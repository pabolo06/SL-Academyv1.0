import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { UsersTable } from '@/components/Users/UsersTable';
import { ApiError } from '@/lib/api';
import { userApi } from '@/lib/api';
import type { AdminUser, User } from '@/types';

jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    userApi: {
      ...actual.userApi,
      getAll: jest.fn(),
      resendInvite: jest.fn(),
      getResendInviteStatus: jest.fn(),
    },
  };
});

const mockedUserApi = jest.mocked(userApi);

const baseUser: AdminUser = {
  id: 'user-1',
  email: 'pending@example.test',
  full_name: 'Pessoa Pendente',
  role: 'manager' as const,
  is_focal_point: false,
  activation_status: 'pending',
  activated_at: null,
  last_sign_in_at: null,
  is_active: true,
  created_at: '2026-08-10T10:00:00Z',
};

function renderTable(users: AdminUser[] = [baseUser]) {
  mockedUserApi.getAll.mockResolvedValue(users);
  return render(<UsersTable />);
}

describe('UsersTable invite resend workflow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows resend only for pending users and never infers it from an email', async () => {
    renderTable([
      baseUser,
      { ...baseUser, id: 'active', full_name: 'Pessoa Ativa', activation_status: 'active', activated_at: '2026-08-10T11:00:00Z' },
      { ...baseUser, id: 'unknown', full_name: 'Status Desconhecido', activation_status: undefined, activated_at: null } as unknown as AdminUser,
      { ...baseUser, id: 'null', full_name: 'Status Nulo', activation_status: null as unknown as User['activation_status'], activated_at: null } as unknown as AdminUser,
    ]);

    expect(await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Criar convite para Pessoa Ativa' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Criar convite para Status Desconhecido' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Criar convite para Status Nulo' })).not.toBeInTheDocument();
  });

  it('separates login completion from active system status', async () => {
    renderTable([
      baseUser,
      {
        ...baseUser,
        id: 'logged-in',
        full_name: 'Pessoa com Login',
        activation_status: 'active',
        activated_at: '2026-08-10T11:00:00Z',
        last_sign_in_at: '2026-08-13T14:00:00Z',
      },
      {
        ...baseUser,
        id: 'inactive-pending',
        full_name: 'Pessoa Inativa',
        is_active: false,
        deleted_at: '2026-08-12T10:00:00Z',
      },
    ]);

    expect(await screen.findByText('Pessoa com Login')).toBeInTheDocument();
    expect(screen.getAllByText('Login realizado').length).toBeGreaterThan(1);
    expect(screen.getAllByText('Login pendente').length).toBeGreaterThan(2);
    expect(screen.getAllByText('Inativo').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Criar convite para Pessoa Inativa' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox', { name: 'Filtrar por login' }), {
      target: { value: 'active' },
    });
    expect(screen.getByText('Pessoa com Login')).toBeInTheDocument();
    expect(screen.queryByText('Pessoa Pendente')).not.toBeInTheDocument();
  });

  it('prevents a double click from starting a second emission for the same row', async () => {
    let resolveResend: ((value: { userId: string; email: string; status: 'resent'; inviteLink: string }) => void) | undefined;
    mockedUserApi.resendInvite.mockReturnValue(new Promise(resolve => { resolveResend = resolve; }));
    renderTable();

    const action = await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' });
    fireEvent.click(action);
    fireEvent.click(action);
    expect(mockedUserApi.resendInvite).toHaveBeenCalledTimes(1);

    resolveResend?.({
      userId: 'user-1',
      email: baseUser.email ?? '',
      status: 'resent',
      inviteLink: 'https://frontend.example/auth/accept-invite?token=safe&type=recovery',
    });
    expect(await screen.findByRole('heading', { name: 'Convite reenviado' })).toBeInTheDocument();
  });

  it('opens the sanitized link in the modal after a successful resend', async () => {
    mockedUserApi.resendInvite.mockResolvedValue({
      userId: 'user-1',
      email: baseUser.email ?? '',
      status: 'resent',
      inviteLink: 'https://frontend.example/auth/accept-invite?token=safe&type=recovery',
    });
    renderTable();

    fireEvent.click(await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' }));

    expect(await screen.findByDisplayValue('https://frontend.example/auth/accept-invite?token=safe&type=recovery')).toBeInTheDocument();
    expect(screen.getByText('Este link vale por 7 dias.')).toBeInTheDocument();
  });

  it('keeps a completed operation consultable and never reuses its key for a new resend', async () => {
    mockedUserApi.resendInvite.mockResolvedValue({
      userId: 'user-1',
      email: baseUser.email ?? '',
      status: 'resent',
      inviteLink: 'https://frontend.example/auth/accept-invite?token=completed&type=recovery',
    });
    mockedUserApi.getResendInviteStatus.mockResolvedValue({
      userId: 'user-1',
      status: 'completed',
      inviteLink: 'https://frontend.example/auth/accept-invite?token=completed&type=recovery',
    });
    renderTable();

    fireEvent.click(await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' }));
    await screen.findByDisplayValue('https://frontend.example/auth/accept-invite?token=completed&type=recovery');
    const firstModal = screen.getByRole('dialog');
    fireEvent.click(within(firstModal).getAllByRole('button', { name: 'Fechar' })[1]);

    const statusAction = await screen.findByRole('button', { name: 'Consultar resultado para Pessoa Pendente' });
    fireEvent.click(statusAction);
    fireEvent.click(screen.getByRole('button', { name: 'Consultar status' }));
    await waitFor(() => expect(mockedUserApi.getResendInviteStatus).toHaveBeenCalledTimes(1));
    expect(mockedUserApi.resendInvite).toHaveBeenCalledTimes(1);
    expect(await screen.findByDisplayValue('https://frontend.example/auth/accept-invite?token=completed&type=recovery')).toBeInTheDocument();

    const secondModal = screen.getByRole('dialog');
    fireEvent.click(within(secondModal).getAllByRole('button', { name: 'Fechar' })[1]);
    fireEvent.click(await screen.findByRole('button', { name: 'Consultar resultado para Pessoa Pendente' }));
    expect(mockedUserApi.resendInvite).toHaveBeenCalledTimes(1);
  });

  it('keeps quota errors visible and disables only the affected row during Retry-After', async () => {
    mockedUserApi.resendInvite.mockRejectedValue(new ApiError(429, 'quota', undefined, 'quota_exceeded', 17));
    renderTable();

    const action = await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' });
    fireEvent.click(action);

    expect(await screen.findByText('Cota deste convite esgotada. Tente novamente em 17s.')).toBeInTheDocument();
    expect(action).toBeDisabled();
  });

  it('handles the manager resend rate limit without confusing it with a per-user quota', async () => {
    mockedUserApi.resendInvite.mockRejectedValue(
      new ApiError(429, 'manager rate limit', undefined, 'resend_rate_limit_exceeded', 9),
    );
    renderTable();

    const action = await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' });
    fireEvent.click(action);

    expect(await screen.findByText('Limite de reenvios do gestor atingido. Tente novamente em 9s.')).toBeInTheDocument();
    expect(action).toBeDisabled();
  });

  it('does not create a permanent cooldown when Retry-After is invalid or absent', async () => {
    mockedUserApi.resendInvite.mockRejectedValue(
      new ApiError(429, 'rate limit', undefined, 'resend_rate_limit_exceeded'),
    );
    renderTable();

    const action = await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' });
    fireEvent.click(action);

    expect(await screen.findByText('Limite de reenvios do gestor atingido. Atualize a lista antes de tentar novamente.')).toBeInTheDocument();
    expect(action).not.toBeDisabled();
  });

  it('refreshes the row after user_already_active and removes resend', async () => {
    mockedUserApi.getAll
      .mockResolvedValueOnce([baseUser])
      .mockResolvedValueOnce([{ ...baseUser, activation_status: 'active', activated_at: '2026-08-10T11:00:00Z' }]);
    mockedUserApi.resendInvite.mockRejectedValue(new ApiError(409, 'active', undefined, 'user_already_active'));
    render(<UsersTable />);

    fireEvent.click(await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' }));

    await waitFor(() => expect(mockedUserApi.getAll).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Criar convite para Pessoa Pendente' })).not.toBeInTheDocument();
    expect(await screen.findByText('Este convite não é mais aplicável porque o usuário já foi ativado.')).toBeInTheDocument();
  });

  it('keeps processing manual and does not emit again after timeout or 503', async () => {
    mockedUserApi.resendInvite.mockRejectedValue(new ApiError(503, 'unavailable'));
    mockedUserApi.getResendInviteStatus.mockResolvedValue({ userId: 'user-1', status: 'processing', inviteLink: null });
    renderTable();

    fireEvent.click(await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' }));
    expect(await screen.findByText('Reenvio em processamento')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Consultar status' }));
    await waitFor(() => expect(mockedUserApi.getResendInviteStatus).toHaveBeenCalledTimes(1));
    expect(mockedUserApi.resendInvite).toHaveBeenCalledTimes(1);
  });

  it('maps a client timeout to a manual processing query', async () => {
    mockedUserApi.resendInvite.mockRejectedValue(new ApiError(408, 'Request timeout'));
    mockedUserApi.getResendInviteStatus.mockResolvedValue({ userId: 'user-1', status: 'processing', inviteLink: null });
    renderTable();

    fireEvent.click(await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' }));

    expect(await screen.findByText('Reenvio em processamento')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Consultar status' }));
    await waitFor(() => expect(mockedUserApi.getResendInviteStatus).toHaveBeenCalledWith('user-1', expect.any(String)));
    expect(mockedUserApi.resendInvite).toHaveBeenCalledTimes(1);
  });

  it('blocks ambiguous operations and uses the same key for manual reconciliation', async () => {
    mockedUserApi.resendInvite.mockRejectedValue(new ApiError(503, 'reconciliation', undefined, 'resend_reconciliation_required'));
    mockedUserApi.getResendInviteStatus.mockResolvedValue({
      userId: 'user-1',
      status: 'ambiguous',
      inviteLink: null,
    });
    renderTable();

    fireEvent.click(await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' }));
    expect(await screen.findByText('Emissão precisa de reconciliação')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Consultar status' }));
    await waitFor(() => expect(mockedUserApi.getResendInviteStatus).toHaveBeenCalledWith('user-1', expect.any(String)));
    expect(mockedUserApi.resendInvite).toHaveBeenCalledTimes(1);
  });

  it('allows a new key after the backend releases an operation', async () => {
    mockedUserApi.resendInvite
      .mockRejectedValueOnce(new ApiError(503, 'processing'))
      .mockResolvedValueOnce({
        userId: 'user-1',
        email: baseUser.email ?? '',
        status: 'resent',
        inviteLink: 'https://frontend.example/auth/accept-invite?token=new&type=recovery',
      });
    mockedUserApi.getResendInviteStatus.mockResolvedValue({ userId: 'user-1', status: 'released', inviteLink: null });
    renderTable();

    fireEvent.click(await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Consultar status' }));
    await waitFor(() => expect(mockedUserApi.getResendInviteStatus).toHaveBeenCalled());

    fireEvent.click(await screen.findByRole('button', { name: 'Criar convite para Pessoa Pendente' }));
    await waitFor(() => expect(mockedUserApi.resendInvite).toHaveBeenCalledTimes(2));
    expect(mockedUserApi.resendInvite.mock.calls[0][1]).not.toBe(mockedUserApi.resendInvite.mock.calls[1][1]);
  });
});
