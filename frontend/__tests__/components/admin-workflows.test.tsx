import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api/client';
import { DeleteAccountDialog } from '@/components/DeleteAccountDialog';
import { UserRoleEditor } from '@/components/UserRoleEditor';
import { PurgeConfirmationDialog } from '@/components/PurgeConfirmationDialog';

const mockReplace = jest.fn();
const mockExecuteDelete = jest.fn();
const mockExecuteUpdate = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace }),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ refresh: jest.fn().mockResolvedValue(null) }),
}));

jest.mock('@/lib/hooks/useAdminWorkflows', () => ({
  useDeleteAccount: () => ({ execute: mockExecuteDelete, isLoading: false }),
  useUpdateUser: () => ({ execute: mockExecuteUpdate, isLoading: false }),
  isSessionInvalidError: (error: unknown) => error instanceof ApiError && error.status === 401,
}));

describe('DeleteAccountDialog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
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
});

describe('UserRoleEditor', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockExecuteUpdate.mockResolvedValue({ status: 'updated', user_id: 'user-1' });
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
});
