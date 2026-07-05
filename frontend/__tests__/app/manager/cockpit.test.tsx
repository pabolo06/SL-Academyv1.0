import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CockpitPage from '@/app/manager/cockpit/page';
import type { CockpitItem, CockpitResponse } from '@/types';

const mockRefreshCockpit = jest.fn();
const mockRefreshInterventions = jest.fn();
const mockCreateIntervention = jest.fn();
const mockInvalidateManagerSWR = jest.fn();
const mockUseManagerCockpit = jest.fn();

jest.mock('@/components/DashboardLayout', () => ({
  DashboardLayout: ({
    children,
    requiredRole,
  }: {
    children: React.ReactNode;
    requiredRole: string;
  }) => (
    <div data-required-role={requiredRole} data-testid="dashboard-layout">
      {children}
    </div>
  ),
}));

jest.mock('@/lib/hooks/useManagerData', () => ({
  invalidateManagerSWR: (...args: unknown[]) => mockInvalidateManagerSWR(...args),
  useManagerCockpit: (...args: unknown[]) => mockUseManagerCockpit(...args),
  useInterventions: () => ({
    createIntervention: mockCreateIntervention,
    refresh: mockRefreshInterventions,
  }),
  useAiTask: () => ({
    task: null,
    isLoading: false,
    isError: null,
    refresh: jest.fn(),
  }),
}));

function makeItem(
  overrides: Partial<CockpitItem> & { team?: { id: string; name: string } } = {}
): CockpitItem {
  return {
    team: { id: 'team-1', name: 'Emergência', ...overrides.team },
    risk_level: 'Alto',
    risk_factors: [
      {
        type: 'doubt',
        label: 'Dúvidas críticas recorrentes',
        score: 8,
        evidences: [
          {
            source: 'doubts',
            label: 'SLA vencido',
            value: '2 dúvidas',
            reference_id: 'doubt-1',
            occurred_at: '2026-07-04T00:00:00Z',
          },
        ],
      },
    ],
    counters: {
      doctors_count: 3,
      pending_doubts_count: 4,
      critical_doubts_count: 2,
      delayed_tracks_count: 1,
      low_test_score_count: 0,
      inactive_doctors_count: 0,
      open_interventions_count: 1,
      overdue_interventions_count: 0,
      schedule_exposures_count: 1,
    },
    actions: [
      {
        type: 'open_team_dossier',
        label: 'Abrir dossiê da equipe',
        href: '/manager/teams/team-1/dossier',
      },
      {
        type: 'create_intervention',
        label: 'Criar intervenção educacional',
        href: '/manager/interventions?team_id=team-1',
      },
    ],
    partial_data: [],
    ...overrides,
  };
}

function makeResponse(items: CockpitItem[] = [makeItem()]): CockpitResponse {
  return {
    filters: {},
    available_filters: {
      teams: items.map((item) => ({ id: item.team.id, name: item.team.name })),
    },
    items,
    generated_at: '2026-07-04T00:00:00Z',
  };
}

function mockCockpitSuccess(response: CockpitResponse = makeResponse()) {
  mockUseManagerCockpit.mockReturnValue({
    cockpit: response,
    isLoading: false,
    isError: null,
    refresh: mockRefreshCockpit,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRefreshCockpit.mockResolvedValue(undefined);
  mockRefreshInterventions.mockResolvedValue(undefined);
  mockCreateIntervention.mockResolvedValue({ id: 'intervention-1' });
  mockInvalidateManagerSWR.mockResolvedValue(undefined);
  mockCockpitSuccess();
});

describe('CockpitPage', () => {
  it('renderiza dentro do DashboardLayout manager-only e usa useManagerCockpit', () => {
    render(<CockpitPage />);

    expect(screen.getByTestId('dashboard-layout')).toHaveAttribute('data-required-role', 'manager');
    expect(mockUseManagerCockpit).toHaveBeenCalledWith({
      risk_level: null,
      team_id: null,
      track_id: null,
      doubt_status: null,
      has_schedule_exposure: null,
    });
  });

  it('exibe generated_at quando disponível', () => {
    render(<CockpitPage />);

    expect(screen.getByTestId('generated-at')).toHaveTextContent(/Gerado em/i);
  });

  it('exibe loading skeleton', () => {
    mockUseManagerCockpit.mockReturnValue({
      cockpit: undefined,
      isLoading: true,
      isError: null,
      refresh: mockRefreshCockpit,
    });

    render(<CockpitPage />);

    expect(screen.getByTestId('loading-state')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Carregando equipe')).toHaveLength(4);
  });

  it('exibe erro recuperável com retry', async () => {
    mockUseManagerCockpit.mockReturnValue({
      cockpit: undefined,
      isLoading: false,
      isError: new Error('Falha de rede'),
      refresh: mockRefreshCockpit,
    });

    render(<CockpitPage />);
    fireEvent.click(screen.getByTestId('retry-button'));

    expect(screen.getByTestId('error-state')).toHaveTextContent('Falha de rede');
    await waitFor(() => expect(mockRefreshCockpit).toHaveBeenCalled());
  });

  it('exibe empty state para filtros sem resultado', () => {
    mockCockpitSuccess(makeResponse([]));

    render(<CockpitPage />);

    expect(screen.getByTestId('empty-state')).toHaveTextContent(
      'Nenhum item encontrado para os filtros aplicados'
    );
  });

  it('lista todos os itens retornados pelo endpoint', () => {
    mockCockpitSuccess(
      makeResponse([
        makeItem({ team: { id: 't1', name: 'UTI' } }),
        makeItem({ team: { id: 't2', name: 'Clínica' }, risk_level: 'Medio' }),
        makeItem({ team: { id: 't3', name: 'Triagem' }, risk_level: 'Baixo' }),
      ])
    );

    render(<CockpitPage />);

    expect(screen.getAllByTestId('team-card')).toHaveLength(3);
    const queue = screen.getByTestId('cockpit-queue');
    expect(within(queue).getByText('UTI')).toBeInTheDocument();
    expect(within(queue).getByText('Clínica')).toBeInTheDocument();
    expect(within(queue).getByText('Triagem')).toBeInTheDocument();
  });

  it('exibe status ativo, risco e contadores exigidos por equipe', () => {
    render(<CockpitPage />);

    const card = screen.getByTestId('team-card');
    expect(within(card).getByText(/Equipe ativa/i)).toBeInTheDocument();
    expect(within(card).getByTestId('risk-badge-alto')).toHaveTextContent('Alto Risco');
    expect(within(card).getByText('3')).toBeInTheDocument();
    expect(within(card).getByText('médicos')).toBeInTheDocument();
    expect(within(card).getByText('dúvidas pendentes')).toBeInTheDocument();
    expect(within(card).getByText('SLA estourado')).toBeInTheDocument();
    expect(within(card).getByText('trilhas críticas')).toBeInTheDocument();
    expect(within(card).getByText('intervenções abertas')).toBeInTheDocument();
  });

  it('usa badges semânticos para Alto, Medio e Baixo', () => {
    mockCockpitSuccess(
      makeResponse([
        makeItem({ team: { id: 't1', name: 'Alto' }, risk_level: 'Alto' }),
        makeItem({ team: { id: 't2', name: 'Medio' }, risk_level: 'Medio' }),
        makeItem({ team: { id: 't3', name: 'Baixo' }, risk_level: 'Baixo' }),
      ])
    );

    render(<CockpitPage />);

    expect(screen.getByTestId('risk-badge-alto')).toHaveClass('text-red-700');
    expect(screen.getByTestId('risk-badge-medio')).toHaveClass('text-amber-700');
    expect(screen.getByTestId('risk-badge-baixo')).toHaveClass('text-green-700');
  });

  it('mostra fatores de risco com severidade e evidências', () => {
    render(<CockpitPage />);

    const factorList = screen.getByTestId('risk-factor-list');
    expect(within(factorList).getByText('Dúvidas críticas recorrentes')).toBeInTheDocument();
    expect(within(factorList).getByText('Alta')).toBeInTheDocument();
    expect(factorList).toHaveTextContent(/SLA vencido: 2 dúvidas/i);
  });

  it('renderiza os cinco filtros operacionais e reflete filtros aplicados', () => {
    render(<CockpitPage />);

    fireEvent.change(screen.getByTestId('filter-risk-level'), { target: { value: 'Alto' } });
    fireEvent.change(screen.getByTestId('filter-team'), { target: { value: 'team-1' } });
    fireEvent.change(screen.getByTestId('filter-track'), { target: { value: 'track-1' } });
    fireEvent.change(screen.getByTestId('filter-doubt-status'), { target: { value: 'pending' } });
    fireEvent.change(screen.getByTestId('filter-schedule-exposure'), {
      target: { value: 'true' },
    });

    expect(screen.getByText('Filtros aplicados')).toBeInTheDocument();
    expect(mockUseManagerCockpit).toHaveBeenLastCalledWith({
      risk_level: 'Alto',
      team_id: 'team-1',
      track_id: 'track-1',
      doubt_status: 'pending',
      has_schedule_exposure: true,
    });
  });

  it('limpar filtros invalida o cockpit e remove estado visual aplicado', async () => {
    render(<CockpitPage />);

    fireEvent.change(screen.getByTestId('filter-risk-level'), { target: { value: 'Alto' } });
    fireEvent.click(screen.getByTestId('clear-filters'));

    expect(screen.getByText('Sem filtros')).toBeInTheDocument();
    await waitFor(() =>
      expect(mockInvalidateManagerSWR).toHaveBeenCalledWith(['manager-cockpit'])
    );
  });

  it('mostra ações rápidas para dossiê, equipe, dúvidas, trilhas e escala', () => {
    render(<CockpitPage />);

    const actions = screen.getByTestId('quick-actions');
    expect(within(actions).getByTestId('action-open_team_dossier')).toHaveAttribute(
      'href',
      '/manager/teams/team-1/dossier'
    );
    expect(within(actions).getByTestId('action-users_by_team')).toHaveAttribute(
      'href',
      '/manager/users?team_id=team-1'
    );
    expect(within(actions).getByTestId('action-doubts_by_team')).toHaveAttribute(
      'href',
      '/manager/doubts?team_id=team-1'
    );
    expect(within(actions).getByTestId('action-tracks_by_team')).toHaveAttribute(
      'href',
      '/manager/tracks?team_id=team-1'
    );
    expect(within(actions).getByTestId('action-schedule')).toHaveAttribute(
      'href',
      '/manager/schedule'
    );
  });

  it('desabilita criação de intervenção quando a action não vem do backend', () => {
    mockCockpitSuccess(makeResponse([makeItem({ actions: [] })]));

    render(<CockpitPage />);

    expect(screen.getByTestId('action-create_intervention')).toBeDisabled();
  });

  it('abre drawer de intervenção a partir de equipe e exige título', () => {
    render(<CockpitPage />);

    fireEvent.click(screen.getByTestId('action-create_intervention'));

    expect(screen.getByRole('dialog')).toHaveTextContent('Equipe: Emergência');
    expect(screen.getByRole('button', { name: 'Criar intervenção' })).toBeDisabled();
  });

  it('envia criação com origin_type cockpit e invalida cockpit/intervenções', async () => {
    render(<CockpitPage />);

    fireEvent.click(screen.getByTestId('action-create_intervention'));
    fireEvent.change(screen.getByLabelText('Título da intervenção'), {
      target: { value: 'Reforço de protocolo' },
    });
    fireEvent.change(screen.getByLabelText('Descrição da intervenção'), {
      target: { value: 'Sessão focada em dúvidas recorrentes' },
    });
    fireEvent.change(screen.getByLabelText('Prazo da intervenção'), {
      target: { value: '2026-07-10' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar intervenção' }));

    await waitFor(() =>
      expect(mockCreateIntervention).toHaveBeenCalledWith({
        team_id: 'team-1',
        origin_type: 'cockpit',
        origin_factor: undefined,
        title: 'Reforço de protocolo',
        description: 'Sessão focada em dúvidas recorrentes',
        due_date: '2026-07-10',
      })
    );
    expect(mockRefreshCockpit).toHaveBeenCalled();
    expect(mockRefreshInterventions).toHaveBeenCalled();
  });

  it('inclui origin_factor quando a intervenção nasce de um fator de risco', async () => {
    render(<CockpitPage />);

    fireEvent.click(screen.getByLabelText('Criar intervenção para Dúvidas críticas recorrentes'));
    fireEvent.change(screen.getByLabelText('Título da intervenção'), {
      target: { value: 'Plano para dúvidas críticas' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar intervenção' }));

    await waitFor(() =>
      expect(mockCreateIntervention).toHaveBeenCalledWith(
        expect.objectContaining({
          origin_type: 'cockpit',
          origin_factor: 'doubt',
          team_id: 'team-1',
        })
      )
    );
  });

  it('mostra erros recuperáveis do drawer sem quebrar a página', async () => {
    mockCreateIntervention.mockRejectedValueOnce(new Error('HTTP 422'));

    render(<CockpitPage />);

    fireEvent.click(screen.getByTestId('action-create_intervention'));
    fireEvent.change(screen.getByLabelText('Título da intervenção'), {
      target: { value: 'Intervenção inválida' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar intervenção' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('HTTP 422'));
    expect(screen.getByTestId('cockpit-queue')).toBeInTheDocument();
  });

  it('exibe aviso de dados parciais quando partial_data tem itens', () => {
    mockCockpitSuccess(
      makeResponse([makeItem({ partial_data: ['doubts', 'schedule'] })])
    );

    render(<CockpitPage />);

    expect(screen.getByTestId('partial-data-notice')).toBeInTheDocument();
    expect(screen.getByTestId('partial-data-notice')).toHaveTextContent('doubts');
    expect(screen.getByTestId('partial-data-notice')).toHaveTextContent('schedule');
  });

  it('nao exibe aviso de dados parciais quando partial_data esta vazio', () => {
    mockCockpitSuccess(makeResponse([makeItem({ partial_data: [] })]));

    render(<CockpitPage />);

    expect(screen.queryByTestId('partial-data-notice')).not.toBeInTheDocument();
  });

  it('contadores urgentes tem estilo vermelho para valores nao zerados', () => {
    mockCockpitSuccess(
      makeResponse([
        makeItem({
          counters: {
            doctors_count: 3,
            pending_doubts_count: 2,
            critical_doubts_count: 5,
            delayed_tracks_count: 2,
            low_test_score_count: 0,
            inactive_doctors_count: 0,
            open_interventions_count: 1,
            overdue_interventions_count: 0,
            schedule_exposures_count: 0,
          },
        }),
      ])
    );

    render(<CockpitPage />);

    const card = screen.getByTestId('team-card');
    // CounterPill: label div is inside the outer pill div → go up two levels
    const slaPill = within(card).getByText('SLA estourado').parentElement;
    expect(slaPill).toHaveClass('border-red-200');
    const delayedPill = within(card).getByText('trilhas críticas').parentElement;
    expect(delayedPill).toHaveClass('border-red-200');
  });

  it('contadores com valor zero sao exibidos como 0 no pill correspondente', () => {
    mockCockpitSuccess(
      makeResponse([
        makeItem({
          counters: {
            doctors_count: 0,
            pending_doubts_count: 0,
            critical_doubts_count: 0,
            delayed_tracks_count: 0,
            low_test_score_count: 0,
            inactive_doctors_count: 0,
            open_interventions_count: 0,
            overdue_interventions_count: 0,
            schedule_exposures_count: 0,
          },
        }),
      ])
    );

    render(<CockpitPage />);

    const card = screen.getByTestId('team-card');
    // valor 0 ainda renderiza o contador; não deve ocultar o pill
    const criticalPill = within(card).getByText('SLA estourado').parentElement;
    // O sibling anterior contém o valor numérico
    const valueEl = criticalPill?.previousElementSibling;
    expect(valueEl).toHaveTextContent('0');
  });

  it('botao de atualizacao invalida cache do cockpit e dispara nova busca', async () => {
    render(<CockpitPage />);

    fireEvent.click(screen.getByTestId('refresh-button'));

    await waitFor(() =>
      expect(mockInvalidateManagerSWR).toHaveBeenCalledWith(['manager-cockpit'])
    );
    await waitFor(() => expect(mockRefreshCockpit).toHaveBeenCalled());
  });

  it('botao de atualizacao fica desabilitado durante carregamento', () => {
    mockUseManagerCockpit.mockReturnValue({
      cockpit: undefined,
      isLoading: true,
      isError: null,
      refresh: mockRefreshCockpit,
    });

    render(<CockpitPage />);

    expect(screen.getByTestId('refresh-button')).toBeDisabled();
  });

  it('filtro de equipe exibe opcoes baseadas em available_filters', () => {
    mockCockpitSuccess(
      makeResponse([
        makeItem({ team: { id: 'team-uti', name: 'UTI' } }),
        makeItem({ team: { id: 'team-em', name: 'Emergência' } }),
      ])
    );

    render(<CockpitPage />);

    const teamSelect = screen.getByTestId('filter-team');
    expect(teamSelect).toBeInTheDocument();
    expect(within(teamSelect).getByText('UTI')).toBeInTheDocument();
    expect(within(teamSelect).getByText('Emergência')).toBeInTheDocument();
  });

  it('drawer fecha e limpa error apos criacao bem-sucedida', async () => {
    render(<CockpitPage />);

    fireEvent.click(screen.getByTestId('action-create_intervention'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Título da intervenção'), {
      target: { value: 'Nova intervenção' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Criar intervenção' }));

    await waitFor(() => expect(mockCreateIntervention).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('generated_at nao exibido quando cockpit esta carregando ou indisponivel', () => {
    mockUseManagerCockpit.mockReturnValue({
      cockpit: undefined,
      isLoading: true,
      isError: null,
      refresh: mockRefreshCockpit,
    });

    render(<CockpitPage />);

    expect(screen.queryByTestId('generated-at')).not.toBeInTheDocument();
  });
});
