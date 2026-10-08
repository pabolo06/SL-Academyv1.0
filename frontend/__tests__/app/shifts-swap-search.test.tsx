/**
 * User feedback: typing a colleague's name beats scrolling the whole candidate list.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ShiftSwapPage from '@/app/shifts/swap/page';
import { scheduleApi, shiftSwapApi } from '@/lib/api';

jest.mock('@/components/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('@/components/Toast', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));

jest.mock('@/lib/api', () => ({
  scheduleApi: { getMyShifts: jest.fn() },
  shiftSwapApi: {
    getMyRequests: jest.fn(),
    getAvailableDoctors: jest.fn(),
    createRequest: jest.fn(),
  },
}));

const future = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

function candidate(doctorId: string, doctorName: string) {
  return { doctorId, doctorName, role: 'doctor', eligible: true, isAvailable: true };
}

async function openCandidates() {
  render(<ShiftSwapPage />);
  fireEvent.click(await screen.findByRole('button', { name: /Manhã/ }));
  await screen.findByText('João Silva');
}

beforeEach(() => {
  jest.mocked(scheduleApi.getMyShifts).mockResolvedValue([
    { id: 'slot-1', slotDate: future, shiftType: 'morning', teamId: 'team-1' },
  ] as never);
  jest.mocked(shiftSwapApi.getMyRequests).mockResolvedValue([]);
  jest.mocked(shiftSwapApi.getAvailableDoctors).mockResolvedValue({
    slotId: 'slot-1',
    teamId: 'team-1',
    teamName: 'Emergência',
    sectorName: '',
    candidates: [
      candidate('d1', 'João Silva'),
      candidate('d2', 'Maria Souza'),
      candidate('d3', 'Ana Paula Lima'),
    ],
  });
});

it('filtra os colegas pelo nome digitado, sem diferenciar maiúsculas nem acentos', async () => {
  await openCandidates();

  fireEvent.change(screen.getByPlaceholderText('Buscar colega pelo nome'), {
    target: { value: 'JOAO' },
  });

  expect(screen.getByText('João Silva')).toBeInTheDocument();
  expect(screen.queryByText('Maria Souza')).not.toBeInTheDocument();
  expect(screen.queryByText('Ana Paula Lima')).not.toBeInTheDocument();
});

it('busca por parte do nome, inclusive sobrenome', async () => {
  await openCandidates();

  fireEvent.change(screen.getByPlaceholderText('Buscar colega pelo nome'), {
    target: { value: 'lima' },
  });

  expect(screen.getByText('Ana Paula Lima')).toBeInTheDocument();
  expect(screen.queryByText('João Silva')).not.toBeInTheDocument();
});

it('avisa quando nenhum colega corresponde e volta a lista inteira ao limpar', async () => {
  await openCandidates();
  const search = screen.getByPlaceholderText('Buscar colega pelo nome');

  fireEvent.change(search, { target: { value: 'pedro' } });
  expect(screen.getByText(/Nenhum colega encontrado/)).toBeInTheDocument();

  fireEvent.change(search, { target: { value: '' } });
  await waitFor(() => expect(screen.getByText('Maria Souza')).toBeInTheDocument());
  expect(screen.getByText('João Silva')).toBeInTheDocument();
});
