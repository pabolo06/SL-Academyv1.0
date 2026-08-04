jest.mock('@/components/DashboardLayout', () => ({
  DashboardLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

jest.mock('@/components/pa-results/PAResultsShell', () => ({
  PAResultsShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  usePAContextQuery: jest.fn(),
}));

jest.mock('@/lib/hooks/usePAData', () => ({
  usePAAnalysis: jest.fn(),
}));

jest.mock('@/components/pa-results/PAResultsAnalytics', () => ({
  AnalyticalTable: () => <div data-testid="analytical-table" />,
  ComparisonStatus: () => <div data-testid="comparison-status" />,
  MetricSummary: () => <div data-testid="metric-summary" />,
  RateCharts: () => <div data-testid="rate-charts" />,
  T0StatusPanel: () => <div data-testid="t0-status" />,
  VolumeChart: () => <div data-testid="volume-chart" />,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import type { PAAnalysis } from '@/types';
import { usePAContextQuery } from '@/components/pa-results/PAResultsShell';
import { usePAAnalysis } from '@/lib/hooks/usePAData';
import PAResultsDashboardPage from '@/app/manager/pa-results/page';

const mockedContext = jest.mocked(usePAContextQuery);
const mockedAnalysisHook = jest.mocked(usePAAnalysis);

const analysis = {
  context: { campaignId: 'c1', sectorId: 's1', insurancePlanId: 'p1', windowDays: 90, campaignActive: false, sectorActive: true, insurancePlanActive: true },
} as PAAnalysis;

beforeEach(() => {
  jest.clearAllMocks();
  mockedContext.mockReturnValue({ context: { campaignId: 'c1', sectorId: 's1', insurancePlanId: 'p1', windowDays: 90 }, updateContext: jest.fn(), queryString: '' });
  mockedAnalysisHook.mockReturnValue({ analysis: undefined, isLoading: false, isValidating: false, error: undefined, refresh: jest.fn() } as never);
});

describe('página do painel de Resultados do PA', () => {
  it('não dispara conteúdo analítico quando o contexto está incompleto', () => {
    mockedContext.mockReturnValue({ context: { campaignId: '', sectorId: 's1', insurancePlanId: 'p1', windowDays: 90 }, updateContext: jest.fn(), queryString: '' });
    render(<PAResultsDashboardPage />);

    expect(screen.getByRole('heading', { name: 'Contexto pendente' })).toBeInTheDocument();
    expect(screen.getByText(/Selecione trilha, setor e convênio/)).toBeInTheDocument();
    expect(screen.queryByTestId('volume-chart')).not.toBeInTheDocument();
    expect(mockedAnalysisHook).toHaveBeenCalledWith(null, 's1', 'p1', 90);
  });

  it('mostra skeleton durante carregamento sem análise anterior', () => {
    mockedAnalysisHook.mockReturnValue({ analysis: undefined, isLoading: true, isValidating: false, error: undefined, refresh: jest.fn() } as never);
    render(<PAResultsDashboardPage />);

    expect(screen.getByLabelText('Carregando análise')).toBeInTheDocument();
  });

  it('mostra erro recuperável e aciona refresh', () => {
    const refresh = jest.fn();
    mockedAnalysisHook.mockReturnValue({ analysis: undefined, isLoading: false, isValidating: false, error: new Error('offline'), refresh } as never);
    render(<PAResultsDashboardPage />);

    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível carregar a análise');
    fireEvent.click(screen.getByRole('button', { name: /Tentar novamente/ }));
    expect(refresh).toHaveBeenCalled();
  });

  it('preserva consulta de contexto inativo e renderiza os blocos analíticos', () => {
    mockedAnalysisHook.mockReturnValue({ analysis, isLoading: false, isValidating: false, error: undefined, refresh: jest.fn() } as never);
    render(<PAResultsDashboardPage />);

    expect(screen.getByRole('status')).toHaveTextContent('Contexto inativo');
    expect(screen.getByTestId('t0-status')).toBeInTheDocument();
    expect(screen.getByTestId('comparison-status')).toBeInTheDocument();
    expect(screen.getByTestId('volume-chart')).toBeInTheDocument();
    expect(screen.getByTestId('rate-charts')).toBeInTheDocument();
    expect(screen.getByTestId('analytical-table')).toBeInTheDocument();
  });
});
