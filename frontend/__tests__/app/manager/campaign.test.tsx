import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import CampaignEditorPage from '@/app/manager/tracks/[trackId]/campaign/page';
import { mandatoryCampaignsApi, teamsApi, userApi } from '@/lib/api';
import type { MandatoryCampaign, MandatoryCampaignStatusResponse } from '@/types';

// The editor refuses to activate a campaign whose current due date is before
// today, so the fixture date has to stay ahead of the wall clock.
const mockDueDate = (() => {
  const value = new Date();
  value.setDate(value.getDate() + 30);
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${value.getFullYear()}-${month}-${day}`;
})();

jest.mock('next/navigation', () => ({
  useParams: () => ({ trackId: 'track-1' }),
}));

jest.mock('@/components/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/lib/hooks/useManagerData', () => ({
  useMandatoryCampaign: () => ({
    campaign: {
      id: 'campaign-1',
      trackId: 'track-1',
      trackTitle: 'Trilha UTI',
      status: 'draft',
      originalDueDate: mockDueDate,
      currentDueDate: mockDueDate,
      activatedAt: null,
      activatedBy: null,
      archivedAt: null,
      createdBy: 'manager-1',
      createdAt: '2026-07-19T12:00:00Z',
      updatedAt: '2026-07-19T12:00:00Z',
      teamScopes: [{ teamId: 'team-1', teamName: 'Equipe Alfa' }],
      sectorScopes: [{ sectorId: 'sector-1', sectorName: 'UTI' }],
      doctorOverrides: [{ doctorId: 'doctor-1', action: 'include' }],
      assignmentSummary: { currentCount: 4, completedCount: 1, pendingCount: 3, exitedCount: 0 },
    },
    isLoading: false,
    isError: null,
    refresh: jest.fn().mockResolvedValue(undefined),
  }),
}));

jest.mock('@/lib/api', () => ({
  ApiError: class MockApiError extends Error {},
  mandatoryCampaignsApi: {
    list: jest.fn(),
    replaceScope: jest.fn(),
    updateDueDate: jest.fn(),
    activate: jest.fn(),
    archive: jest.fn(),
  },
  teamsApi: {
    listTeams: jest.fn(),
    listSectors: jest.fn(),
  },
  userApi: {
    getAll: jest.fn(),
  },
}));

describe('Campaign editor', () => {
  beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterAll(() => {
    delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(mandatoryCampaignsApi.activate).mockImplementation(
      async () =>
        ({
          id: 'campaign-1',
          trackId: 'track-1',
          trackTitle: 'Trilha UTI',
          status: 'active',
          originalDueDate: mockDueDate,
          currentDueDate: mockDueDate,
          activatedAt: '2026-07-19T13:00:00Z',
          activatedBy: 'manager-1',
          archivedAt: null,
          createdBy: 'manager-1',
          createdAt: '2026-07-19T12:00:00Z',
          updatedAt: '2026-07-19T13:00:00Z',
          teamScopes: [{ teamId: 'team-1', teamName: 'Equipe Alfa' }],
          sectorScopes: [{ sectorId: 'sector-1', sectorName: 'UTI' }],
          doctorOverrides: [{ doctorId: 'doctor-1', action: 'include' }],
          assignmentSummary: { currentCount: 4, completedCount: 0, pendingCount: 4, exitedCount: 0 },
        }) as MandatoryCampaign
    );
    jest.mocked(mandatoryCampaignsApi.archive).mockResolvedValue({
      id: 'campaign-1',
      status: 'archived',
      archivedAt: '2026-07-19T13:00:00Z',
      originalDueDate: mockDueDate,
      currentDueDate: mockDueDate,
      assignmentSummary: { currentCount: 0, completedCount: 1, pendingCount: 0, exitedCount: 3 },
    } satisfies MandatoryCampaignStatusResponse);
    jest.mocked(teamsApi.listTeams).mockResolvedValue([
      {
        id: 'team-1',
        name: 'Equipe Alfa',
        sectorId: 'sector-1',
        sectorName: 'UTI',
        description: null,
        isActive: true,
        activeDoctorsCount: 2,
        members: [],
      },
      {
        id: 'team-2',
        name: 'Equipe Beta',
        sectorId: 'sector-2',
        sectorName: 'Emergência',
        description: null,
        isActive: true,
        activeDoctorsCount: 3,
        members: [],
      },
    ]);
    jest.mocked(teamsApi.listSectors).mockResolvedValue([
      { id: 'sector-1', name: 'UTI', description: null, isActive: true },
      { id: 'sector-2', name: 'Emergência', description: null, isActive: true },
    ]);
    jest.mocked(userApi.getAll).mockResolvedValue([
      {
        id: 'doctor-1',
        full_name: 'Dra. Ana',
        email: 'ana@example.com',
        role: 'doctor',
        is_focal_point: false,
        activation_status: 'active',
        activated_at: '2026-07-19T12:00:00Z',
        last_sign_in_at: '2026-07-19T12:00:00Z',
        is_active: true,
        created_at: '2026-07-19T12:00:00Z',
      },
    ]);
    jest.mocked(mandatoryCampaignsApi.list).mockResolvedValue({
      items: [
        {
          id: 'archived-1',
          trackId: 'track-1',
          trackTitle: 'Trilha UTI',
          status: 'archived',
          originalDueDate: '2026-07-10',
          currentDueDate: '2026-07-10',
          archivedAt: '2026-07-11T12:00:00Z',
          createdAt: '2026-07-01T12:00:00Z',
          updatedAt: '2026-07-11T12:00:00Z',
        },
      ],
      nextCursor: null,
    });
  });

  it('shows the current campaign summary separately from archived history', async () => {
    render(<CampaignEditorPage />);

    expect(await screen.findByText('Trilha UTI')).toBeInTheDocument();
    expect(await screen.findByLabelText(/Equipe Alfa/)).toBeInTheDocument();
    expect(screen.getByText('Rascunho')).toBeInTheDocument();
    expect(screen.getByText('Histórico arquivado')).toBeInTheDocument();
    expect(screen.getByText('Prazo original: 10 de jul. de 2026')).toBeInTheDocument();
  });

  it('sends the complete selected scope instead of applying implicit defaults', async () => {
    render(<CampaignEditorPage />);

    const betaTeam = await screen.findByLabelText(/Equipe Beta/);
    const emergencySector = screen.getByLabelText(/Emergência/);
    const saveScopeButton = screen.getByRole('button', { name: /Salvar público/i });
    await act(async () => {
      fireEvent.click(betaTeam);
      fireEvent.click(emergencySector);
      fireEvent.click(saveScopeButton);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(await screen.findByText('Escopo substituído com sucesso.')).toBeInTheDocument();

    await waitFor(() => {
      expect(mandatoryCampaignsApi.replaceScope).toHaveBeenCalledWith('campaign-1', {
        teamIds: ['team-1', 'team-2'],
        sectorIds: ['sector-1', 'sector-2'],
        doctorOverrides: [{ doctorId: 'doctor-1', action: 'include' }],
      });
    });
  });

  it('rejects a due date before today before sending the mutation', async () => {
    render(<CampaignEditorPage />);

    await act(async () => {
      fireEvent.change(await screen.findByLabelText('Data vigente'), {
        target: { value: '2020-01-01' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Definir prazo/i }));
    });

    expect(await screen.findByText('A data de vencimento não pode ser anterior ao dia corrente.')).toBeInTheDocument();
    expect(mandatoryCampaignsApi.updateDueDate).not.toHaveBeenCalled();
  });

  it('requires explicit confirmation before activating the campaign', async () => {
    render(<CampaignEditorPage />);

    fireEvent.click(screen.getByRole('button', { name: /Ativar campanha/i }));
    expect(await screen.findByRole('heading', { name: 'Ativar campanha?' })).toBeInTheDocument();
    expect(mandatoryCampaignsApi.activate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Confirmar ativação/i }));

    await waitFor(() => {
      expect(mandatoryCampaignsApi.replaceScope).toHaveBeenCalledWith('campaign-1', {
        teamIds: ['team-1'],
        sectorIds: ['sector-1'],
        doctorOverrides: [{ doctorId: 'doctor-1', action: 'include' }],
      });
      expect(mandatoryCampaignsApi.activate).toHaveBeenCalledWith('campaign-1', {
        currentDueDate: mockDueDate,
      });
    });
  });

  it('keeps the selected form state after a recoverable activation error', async () => {
    jest.mocked(mandatoryCampaignsApi.activate).mockRejectedValueOnce(new Error('422: escopo inválido'));
    render(<CampaignEditorPage />);

    const betaTeam = await screen.findByLabelText(/Equipe Beta/);
    fireEvent.click(betaTeam);
    fireEvent.click(screen.getByRole('button', { name: /Ativar campanha/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar ativação/i }));

    expect((await screen.findAllByText('422: escopo inválido')).length).toBe(2);
    expect(betaTeam).toBeChecked();
  });

  it('shows the assignment summary before and after archiving', async () => {
    render(<CampaignEditorPage />);

    fireEvent.click(screen.getByRole('button', { name: /Arquivar campanha/i }));
    expect(await screen.findByRole('heading', { name: 'Arquivar campanha?' })).toBeInTheDocument();
    expect(screen.getAllByText('4').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Confirmar arquivamento/i }));

    expect(await screen.findByText('Resumo do arquivamento')).toBeInTheDocument();
    expect(mandatoryCampaignsApi.archive).toHaveBeenCalledWith('campaign-1');
    expect(screen.getByText('Campanha arquivada. A versão arquivada ficou disponível no histórico.')).toBeInTheDocument();
  });
});
