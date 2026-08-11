import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '@/lib/api/client';
import { DeleteAccountDialog } from '@/components/DeleteAccountDialog';
import { UserRoleEditor } from '@/components/UserRoleEditor';
import { PurgeConfirmationDialog } from '@/components/PurgeConfirmationDialog';
import { PurgeDeletedRecordsPanel } from '@/components/PurgeDeletedRecordsPanel';

const mockReplace = jest.fn();
const mockExecuteDelete = jest.fn();
const mockExecuteUpdate = jest.fn();
const mockPreview = jest.fn();
const mockExecutePurge = jest.fn();
const mockRefresh = jest.fn();
let mockDeleteIsLoading = false;
let mockUpdateIsLoading = false;
let mockPurgeIsLoading = false;

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace }),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ refresh: mockRefresh }),
}));

jest.mock('@/lib/hooks/useAdminWorkflows', () => ({
  useDeleteAccount: () => ({ execute: mockExecuteDelete, isLoading: mockDeleteIsLoading }),
  useUpdateUser: () => ({ execute: mockExecuteUpdate, isLoading: mockUpdateIsLoading }),
  usePurgeDeletedRecords: () => {
    const React = jest.requireActual<typeof import('react')>('react');
    const [lastResponse, setLastResponse] = React.useState<{
      dry_run: boolean;
      total_purged: number;
      purged_by_table: Record<string, number>;
    } | null>(null);
    const preview = async (endpoint: 'purge' | 'purge-deleted' = 'purge') => {
      const response = await mockPreview(endpoint);
      setLastResponse(response);
      return response;
    };
    const execute = async (endpoint: 'purge' | 'purge-deleted' = 'purge') => {
      const response = await mockExecutePurge(endpoint);
      setLastResponse(response);
      return response;
    };
    return { preview, execute, isLoading: mockPurgeIsLoading, error: null, lastResponse };
  },
  isSessionInvalidError: (error: unknown) => error instanceof ApiError && error.status === 401,
}));

describe('DeleteAccountDialog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDeleteIsLoading = false;
    mockUpdateIsLoading = false;
    mockPurgeIsLoading = false;
    mockExecuteDelete.mockResolvedValue({ success: true, message: 'deleted' });
  });

  it('requires the explicit confirmation and uses stacked mobile actions', () => {
    render(<DeleteAccountDialog open onClose={jest.fn()} />);
    const submit = screen.getByRole('button', { name: 'Excluir conta' });
    expect(submit).toBeDisabled();
    expect(screen.getByRole('dialog').querySelector('.flex-col.md\\:flex-row')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Digite/i), { target: { value: 'EXCLUIR' } });
    expect(submit).toBeEnabled();
  });

  it('keeps the dialog open with the revocation message on recoverable failures', async () => {
    mockExecuteDelete.mockRejectedValue(new ApiError(503, 'unavailable'));
    render(<DeleteAccountDialog open onClose={jest.fn()} />);
    fireEvent.change(screen.getByLabelText(/Digite/i), { target: { value: 'EXCLUIR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Excluir conta' }));

    expect(await screen.findByText('Revogação não confirmada. Tente novamente.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('redirects only after the delete request succeeds', async () => {
    render(<DeleteAccountDialog open onClose={jest.fn()} />);
    fireEvent.change(screen.getByLabelText(/Digite/i), { target: { value: 'EXCLUIR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Excluir conta' }));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/login?reason=account_deleted'));
  });

  it('keeps the dialog open when the server does not confirm completion', async () => {
    mockExecuteDelete.mockResolvedValue({ success: false, message: 'pending' });
    render(<DeleteAccountDialog open onClose={jest.fn()} />);
    fireEvent.change(screen.getByLabelText(/Digite/i), { target: { value: 'EXCLUIR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Excluir conta' }));

    expect(await screen.findByText('Não foi possível excluir a conta. Tente novamente.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('uses inline actions from the 768px breakpoint upward', () => {
    render(<DeleteAccountDialog open onClose={jest.fn()} />);
    expect(screen.getByRole('dialog').querySelector('.flex-col.md\\:flex-row')).toBeInTheDocument();
  });

  it('blocks all destructive controls while account deletion is in progress', () => {
    mockDeleteIsLoading = true;
    render(<DeleteAccountDialog open onClose={jest.fn()} />);

    const confirmation = screen.getByLabelText(/Digite/i);
    expect(confirmation).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Excluindo...' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    expect(screen.getByText('Excluindo...')).toBeInTheDocument();
  });
});

describe('UserRoleEditor', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockExecuteUpdate.mockResolvedValue({ status: 'updated', user_id: 'user-1' });
    mockRefresh.mockResolvedValue(null);
  });

  it('sends only the changed role and updates after the backend confirms it', async () => {
    const onUpdated = jest.fn();
    render(<UserRoleEditor user={{ id: 'user-1', role: 'doctor' }} onUpdated={onUpdated} />);

    fireEvent.change(screen.getByLabelText('Papel do usuário'), { target: { value: 'manager' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar papel' }));

    await waitFor(() => expect(mockExecuteUpdate).toHaveBeenCalledWith('user-1', { role: 'manager' }));
    expect(onUpdated).toHaveBeenCalledWith('manager');
  });

  it('preserves the previous role after a transactional failure', async () => {
    mockExecuteUpdate.mockRejectedValue(new ApiError(409, 'conflict'));
    render(<UserRoleEditor user={{ id: 'user-1', role: 'doctor' }} />);

    fireEvent.change(screen.getByLabelText('Papel do usuário'), { target: { value: 'manager' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar papel' }));

    expect(await screen.findByText('Falha transacional. O papel anterior foi preservado.')).toBeInTheDocument();
    expect(screen.getByLabelText('Papel do usuário')).toHaveValue('doctor');
  });

  it('revalidates the session after an applicable 401', async () => {
    mockExecuteUpdate.mockRejectedValue(new ApiError(401, 'session expired', undefined, 'AUTH_SESSION_INVALID'));
    render(<UserRoleEditor user={{ id: 'user-1', role: 'doctor' }} />);

    fireEvent.change(screen.getByLabelText('Papel do usuário'), { target: { value: 'manager' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar papel' }));

    await screen.findByText('Sua sessão expirou. Atualize a página para entrar novamente.');
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
  });

  it('disables role editing while the server transaction is in progress', () => {
    mockUpdateIsLoading = true;
    render(<UserRoleEditor user={{ id: 'user-1', role: 'doctor' }} />);

    expect(screen.getByLabelText('Papel do usuário')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Salvar papel' })).toBeDisabled();
  });
});

describe('PurgeDeletedRecordsPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPurgeIsLoading = false;
    mockPreview.mockResolvedValue({ dry_run: true, total_purged: 0, purged_by_table: {} });
    mockExecutePurge.mockResolvedValue({ dry_run: false, total_purged: 0, purged_by_table: {} });
  });

  it('uses the canonical alias for preview and keeps destructive action disabled before preview', async () => {
    render(<PurgeDeletedRecordsPanel />);

    expect(screen.getByRole('button', { name: /Executar purge/i })).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Visualizar preview/i }));
    });
    expect(mockPreview).toHaveBeenCalledWith('purge');
  });

  it('shows the empty preview message and does not offer destructive execution', async () => {
    render(<PurgeDeletedRecordsPanel />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Visualizar preview/i }));
    });

    expect(await screen.findByText('Nenhum registro elegível para purge')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Executar purge/i })).toBeDisabled();
  });

  it('opens confirmation after a non-empty preview and executes the protected alias', async () => {
    mockPreview.mockResolvedValueOnce({ dry_run: true, total_purged: 2, purged_by_table: { users: 2 } });
    render(<PurgeDeletedRecordsPanel endpoint="purge-deleted" />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Visualizar preview/i }));
    });
    await screen.findByText('Resultado do preview');
    fireEvent.click(screen.getByRole('button', { name: /Executar purge/i }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Executar purge/i }));
    });

    await waitFor(() => expect(mockExecutePurge).toHaveBeenCalledWith('purge-deleted'));
  });

  it('supports the protected purge-deleted alias without exposing security tokens', async () => {
    render(<PurgeDeletedRecordsPanel endpoint="purge-deleted" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Visualizar preview/i }));
    });

    expect(mockPreview).toHaveBeenCalledWith('purge-deleted');
    expect(screen.queryByText(/csrf|token/i)).not.toBeInTheDocument();
  });

  it('shows the preview loading state and keeps destructive execution disabled', () => {
    mockPurgeIsLoading = true;
    render(<PurgeDeletedRecordsPanel />);

    expect(screen.getByRole('button', { name: /Consultando/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Executar purge/i })).toBeDisabled();
  });

  it('shows a recoverable preview error and retries the same endpoint', async () => {
    mockPreview
      .mockRejectedValueOnce(new ApiError(503, 'unavailable'))
      .mockResolvedValueOnce({ dry_run: true, total_purged: 1, purged_by_table: { users: 1 } });
    render(<PurgeDeletedRecordsPanel endpoint="purge-deleted" />);

    fireEvent.click(screen.getByRole('button', { name: /Visualizar preview/i }));
    expect(await screen.findByText('O serviço de purge está indisponível. Tente novamente.'))
      .toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/i }));
    await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(2));
    expect(mockPreview).toHaveBeenNthCalledWith(2, 'purge-deleted');
    expect(await screen.findByText('Resultado do preview')).toBeInTheDocument();
  });

  it('renders the confirmed purge result only after the destructive request succeeds', async () => {
    mockPreview.mockResolvedValueOnce({ dry_run: true, total_purged: 2, purged_by_table: { users: 2 } });
    mockExecutePurge.mockResolvedValueOnce({ dry_run: false, total_purged: 2, purged_by_table: { users: 2 } });
    render(<PurgeDeletedRecordsPanel />);

    fireEvent.click(screen.getByRole('button', { name: /Visualizar preview/i }));
    await screen.findByText('Resultado do preview');
    fireEvent.click(screen.getByRole('button', { name: /Executar purge/i }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Executar purge/i }));

    await waitFor(() => expect(screen.getByText('Purge concluído')).toBeInTheDocument());
    expect(screen.getAllByText('2')).toHaveLength(3);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('PurgeConfirmationDialog', () => {
  it('keeps the confirmation dialog within 480px and stacks mobile counts/actions', () => {
    render(
      <PurgeConfirmationDialog
        open
        total={12}
        isLoading={false}
        onClose={jest.fn()}
        onConfirm={jest.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass('max-w-[480px]');
    expect(dialog.querySelector('.grid-cols-1.md\\:grid-cols-2')).toBeInTheDocument();
    expect(dialog.querySelector('.flex-col.md\\:flex-row')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  it('switches counts and actions to inline layout at 768px', () => {
    render(
      <PurgeConfirmationDialog
        open
        total={12}
        isLoading={false}
        onClose={jest.fn()}
        onConfirm={jest.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('.grid-cols-1.md\\:grid-cols-2')).toBeInTheDocument();
    expect(dialog.querySelector('.flex-col.md\\:flex-row')).toBeInTheDocument();
  });

  it('keeps destructive confirmation disabled and exposes retry while executing', () => {
    const onRetry = jest.fn();
    render(
      <PurgeConfirmationDialog
        open
        total={12}
        isLoading
        error="Falha transacional"
        onClose={jest.fn()}
        onConfirm={jest.fn()}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByRole('button', { name: 'Executando...' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
