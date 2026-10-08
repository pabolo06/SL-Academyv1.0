import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ManagerOnCallPage from '@/app/manager/on-call/page';
import { createIdempotencyKey, onCallApi, shiftsApi } from '@/lib/api';

jest.mock('@/components/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('@/lib/api', () => ({
  createIdempotencyKey: jest.fn(),
  formatPhone: (phone: string) => phone,
  onCallApi: {
    getSpecialties: jest.fn(),
    getContacts: jest.fn(),
    getRoster: jest.fn(),
    createAssignmentsBulk: jest.fn(),
    createSpecialty: jest.fn(),
    createContact: jest.fn(),
    createAssignment: jest.fn(),
    deleteSpecialty: jest.fn(),
    deleteContact: jest.fn(),
    deleteAssignment: jest.fn(),
    downloadImportTemplate: jest.fn(),
    requestImportPreview: jest.fn(),
    confirmImport: jest.fn(),
    retryImportPreview: jest.fn(),
  },
  shiftsApi: { listShifts: jest.fn() },
}));

const mockedOnCallApi = onCallApi as jest.Mocked<typeof onCallApi>;
const mockedShiftsApi = shiftsApi as jest.Mocked<typeof shiftsApi>;
const mockedCreateIdempotencyKey = createIdempotencyKey as jest.MockedFunction<
  typeof createIdempotencyKey
>;

const activeShifts = [
  {
    id: 'night', key: 'night', label: 'Noturno', startTime: '19:00', endTime: '07:00',
    color: 'violet' as const, position: 2, isActive: true,
  },
  {
    id: 'morning', key: 'morning', label: 'Manhã', startTime: '07:00', endTime: '13:00',
    color: 'amber' as const, position: 1, isActive: true,
  },
];

function setLoadResponses(shifts = activeShifts) {
  mockedOnCallApi.getSpecialties.mockResolvedValue({
    specialties: [{ id: 'ped', name: 'Pediatria', position: 1, is_active: true }],
  });
  mockedOnCallApi.getContacts.mockResolvedValue({
    contacts: [
      {
        id: 'contact-1', specialty_id: 'ped', full_name: 'Dra. Ana', phone: '+5511999999999',
        is_active: true,
      },
      {
        id: 'contact-2', specialty_id: 'ped', full_name: 'Dr. Bruno', phone: '+5511888888888',
        is_active: true,
      },
    ],
  });
  mockedOnCallApi.getRoster.mockResolvedValue({
    timezone: 'America/Sao_Paulo', start: '', end: '', assignments: [],
  });
  mockedShiftsApi.listShifts.mockResolvedValue(shifts);
}

async function renderLoaded(expectedContactOptions = 2) {
  render(<ManagerOnCallPage />);
  await waitFor(() =>
    expect(screen.getAllByRole('option', { name: /Dra\. Ana/ })).toHaveLength(expectedContactOptions)
  );
}

async function selectBulkBasics(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(screen.getByLabelText('Contato do lançamento por turno'), 'contact-1');
  fireEvent.change(screen.getByLabelText('Data avulsa'), { target: { value: '2026-10-10' } });
  await user.click(screen.getAllByRole('button', { name: 'Adicionar' })[1]);
  await user.click(screen.getByRole('checkbox', { name: /Manhã/ }));
}

describe('ManagerOnCallPage bulk shift launch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setLoadResponses();
    mockedCreateIdempotencyKey.mockReturnValue('key-1');
  });

  it('loads only active shifts by position, signals a night shift, and manages unique inclusive date chips', async () => {
    const user = userEvent.setup();
    await renderLoaded();

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes[0]).toHaveAccessibleName(/Manhã/);
    expect(screen.getByText('19:00 – 07:00 (+1 dia)')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Data inicial do intervalo'), { target: { value: '2026-10-10' } });
    fireEvent.change(screen.getByLabelText('Data final do intervalo'), { target: { value: '2026-10-12' } });
    await user.click(screen.getByRole('button', { name: 'Adicionar intervalo' }));
    expect(screen.getByText('2026-10-10')).toBeInTheDocument();
    expect(screen.getByText('2026-10-11')).toBeInTheDocument();
    expect(screen.getByText('2026-10-12')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Data avulsa'), { target: { value: '2026-10-10' } });
    await user.click(screen.getAllByRole('button', { name: 'Adicionar' })[1]);
    expect(screen.getAllByText('2026-10-10')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Remover 2026-10-11' }));
    expect(screen.queryByText('2026-10-11')).not.toBeInTheDocument();
  });

  it('keeps an inverted range in place and explains why no dates were added', async () => {
    const user = userEvent.setup();
    await renderLoaded();

    const start = screen.getByLabelText('Data inicial do intervalo') as HTMLInputElement;
    const end = screen.getByLabelText('Data final do intervalo') as HTMLInputElement;
    fireEvent.change(start, { target: { value: '2026-10-12' } });
    fireEvent.change(end, { target: { value: '2026-10-10' } });
    await user.click(screen.getByRole('button', { name: 'Adicionar intervalo' }));

    expect(start.value).toBe('2026-10-12');
    expect(end.value).toBe('2026-10-10');
    expect(screen.getByText('A data final não pode ser anterior à data inicial.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Remover 2026/ })).not.toBeInTheDocument();
  });

  it('calculates the full local preview and blocks a batch above 250 without truncating it', async () => {
    const user = userEvent.setup();
    await renderLoaded();

    fireEvent.change(screen.getByLabelText('Data inicial do intervalo'), { target: { value: '2026-01-01' } });
    fireEvent.change(screen.getByLabelText('Data final do intervalo'), { target: { value: '2026-05-06' } });
    await user.click(screen.getByRole('button', { name: 'Adicionar intervalo' }));
    await user.click(screen.getByRole('checkbox', { name: /Manhã/ }));
    await user.click(screen.getByRole('checkbox', { name: /Noturno/ }));

    expect(screen.getByText('252 atribuição(ões)')).toBeInTheDocument();
    expect(screen.getByText(/O lote tem 252 atribuições/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar lançamento por turno' })).toBeDisabled();
  });

  it('preserves and reuses the key after an error, then discards it when the contact changes', async () => {
    const user = userEvent.setup();
    mockedCreateIdempotencyKey.mockReturnValueOnce('key-1').mockReturnValueOnce('key-2');
    mockedOnCallApi.createAssignmentsBulk
      .mockRejectedValueOnce({ status: 422, message: 'Dados inválidos' })
      .mockRejectedValueOnce({ status: 422, message: 'Dados inválidos' })
      .mockRejectedValueOnce({ status: 422, message: 'Dados inválidos' });
    await renderLoaded();
    await selectBulkBasics(user);

    await user.click(screen.getByRole('button', { name: 'Confirmar lançamento por turno' }));
    await waitFor(() => expect(mockedOnCallApi.createAssignmentsBulk).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: 'Confirmar lançamento por turno' }));
    await waitFor(() => expect(mockedOnCallApi.createAssignmentsBulk).toHaveBeenCalledTimes(2));
    expect(mockedOnCallApi.createAssignmentsBulk.mock.calls[0]?.[1]).toBe('key-1');
    expect(mockedOnCallApi.createAssignmentsBulk.mock.calls[1]?.[1]).toBe('key-1');

    await user.selectOptions(screen.getByLabelText('Contato do lançamento por turno'), 'contact-2');
    await user.click(screen.getByRole('button', { name: 'Confirmar lançamento por turno' }));
    await waitFor(() => expect(mockedOnCallApi.createAssignmentsBulk).toHaveBeenCalledTimes(3));
    expect(mockedOnCallApi.createAssignmentsBulk.mock.calls[2]?.[1]).toBe('key-2');
  });

  it('clears the selection and reloads all on-call data after successful materialization', async () => {
    const user = userEvent.setup();
    mockedOnCallApi.createAssignmentsBulk.mockResolvedValue({ created_count: 1 });
    await renderLoaded();
    await selectBulkBasics(user);
    await user.click(screen.getByRole('button', { name: 'Confirmar lançamento por turno' }));

    await screen.findByText('1 atribuição(ões) de sobreaviso criada(s)');
    expect(screen.getByText('Adicione pelo menos uma data para montar o lote.')).toBeInTheDocument();
    expect(mockedOnCallApi.getSpecialties).toHaveBeenCalledTimes(2);
    expect(mockedOnCallApi.getContacts).toHaveBeenCalledTimes(2);
    expect(mockedOnCallApi.getRoster).toHaveBeenCalledTimes(2);
    expect(mockedShiftsApi.listShifts).toHaveBeenCalledTimes(2);
  });

  it('requires an explicit reload and confirmation after a 409, with a fresh key', async () => {
    const user = userEvent.setup();
    mockedCreateIdempotencyKey.mockReturnValueOnce('first-key').mockReturnValueOnce('second-key');
    mockedOnCallApi.createAssignmentsBulk
      .mockRejectedValueOnce({ status: 409, message: 'Ambiguous' })
      .mockResolvedValueOnce({ created_count: 1 });
    await renderLoaded();
    await selectBulkBasics(user);
    await user.click(screen.getByRole('button', { name: 'Confirmar lançamento por turno' }));

    await screen.findByRole('button', { name: 'Recarregar escala' });
    expect(screen.getByRole('button', { name: 'Confirmar lançamento por turno' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Recarregar escala' }));
    await waitFor(() => expect(mockedShiftsApi.listShifts).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole('button', { name: 'Conferi, lançar novamente' }));

    await waitFor(() => expect(mockedOnCallApi.createAssignmentsBulk).toHaveBeenCalledTimes(2));
    expect(mockedOnCallApi.createAssignmentsBulk.mock.calls.map((call) => call[1]))
      .toEqual(['first-key', 'second-key']);
  });

  it('adds the import panel between the manual flows without touching their controls or calls', async () => {
    const user = userEvent.setup();
    mockedOnCallApi.createAssignmentsBulk.mockResolvedValue({ created_count: 1 });
    await renderLoaded();

    const headings = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
    expect(headings.indexOf('Importar planilha')).toBe(headings.indexOf('Lançar por turno') + 1);
    expect(headings.indexOf('Lançar sobreaviso')).toBe(headings.indexOf('Importar planilha') + 1);

    const freePeriod = screen.getByText('Lançar sobreaviso').closest('section') as HTMLElement;
    expect(within(freePeriod).getByRole('button', { name: 'Lançar' })).toBeEnabled();
    expect(within(freePeriod).getByRole('button', { name: 'Preencher 24h (07h→07h)' })).toBeInTheDocument();

    await selectBulkBasics(user);
    await user.click(screen.getByRole('button', { name: 'Confirmar lançamento por turno' }));
    await screen.findByText('1 atribuição(ões) de sobreaviso criada(s)');
    expect(mockedOnCallApi.createAssignmentsBulk).toHaveBeenCalledWith(
      { contact_id: 'contact-1', dates: ['2026-10-10'], shift_ids: ['morning'] },
      'key-1',
    );
    for (const method of [
      mockedOnCallApi.downloadImportTemplate,
      mockedOnCallApi.requestImportPreview,
      mockedOnCallApi.confirmImport,
      mockedOnCallApi.retryImportPreview,
    ]) {
      expect(method).not.toHaveBeenCalled();
    }
  });

  it('keeps the free-period form available when no active shift exists', async () => {
    setLoadResponses([{ ...activeShifts[0], isActive: false }]);
    await renderLoaded(1);

    expect(screen.getByText('Não há turnos configurados e ativos para lançamento em lote.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    const freePeriod = screen.getByText('Lançar sobreaviso').closest('section');
    expect(freePeriod).not.toBeNull();
    expect(within(freePeriod as HTMLElement).getByRole('button', { name: 'Lançar' })).toBeEnabled();
  });
});
