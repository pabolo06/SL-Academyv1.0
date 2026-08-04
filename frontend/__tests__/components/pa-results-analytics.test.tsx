jest.mock('recharts', () => ({
  CartesianGrid: () => null,
  Legend: () => null,
  Line: () => null,
  LineChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ReferenceLine: ({ label }: { label?: { value?: string } }) => <span>{label?.value}</span>,
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));

import { render, screen } from '@testing-library/react';
import type { PAAnalysis } from '@/types';
import {
  AnalyticalTable,
  ComparisonStatus,
  MetricSummary,
  RateCharts,
  T0StatusPanel,
  VolumeChart,
} from '@/components/pa-results/PAResultsAnalytics';

const baseAnalysis: PAAnalysis = {
  context: {
    campaignId: 'campaign-1',
    sectorId: 'sector-1',
    insurancePlanId: 'plan-1',
    windowDays: 90,
    campaignActive: true,
    sectorActive: true,
    insurancePlanActive: true,
  },
  t0: {
    status: 'fixed',
    pendingReason: null,
    effectiveAt: '2026-03-15T12:00:00Z',
    fixedAt: '2026-03-16T12:00:00Z',
    eligibleCount: 10,
    completedCount: 8,
    adherenceState: 'available',
    adherencePercentage: 80,
  },
  monthly: [
    {
      competenceMonth: '2026-02-01',
      availability: 'available',
      paVisits: 12,
      paOriginatedAdmissions: 3,
      wardOriginatedRequests: 6,
      wardDenials: 1,
      icuOriginatedRequests: 4,
      icuAsWardCases: 0,
      rates: {
        paConversion: { numerator: 3, denominator: 12, percentage: 25, state: 'available' },
        wardDenial: { numerator: 1, denominator: 6, percentage: 16.67, state: 'available' },
        icuReclassification: { numerator: 0, denominator: 4, percentage: 0, state: 'available' },
      },
    },
    {
      competenceMonth: '2026-03-01',
      availability: 'excluded',
      paVisits: null,
      paOriginatedAdmissions: null,
      wardOriginatedRequests: null,
      wardDenials: null,
      icuOriginatedRequests: null,
      icuAsWardCases: null,
      rates: {
        paConversion: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' },
        wardDenial: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' },
        icuReclassification: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' },
      },
    },
  ],
  comparison: {
    state: 'available',
    before: { months: ['2026-02-01'], consolidated: null },
    after: {
      months: ['2026-04-01'],
      consolidated: {
        paVisits: 0,
        paOriginatedAdmissions: 0,
        wardOriginatedRequests: 3,
        wardDenials: 0,
        icuOriginatedRequests: 2,
        icuAsWardCases: 0,
        rates: {
          paConversion: { numerator: 0, denominator: 0, percentage: null, state: 'not_applicable' },
          wardDenial: { numerator: 0, denominator: 3, percentage: 0, state: 'available' },
          icuReclassification: { numerator: 0, denominator: 2, percentage: 0, state: 'available' },
        },
      },
    },
    absoluteDifferences: { paVisits: 0, paOriginatedAdmissions: 0, wardOriginatedRequests: 0, wardDenials: 0, icuOriginatedRequests: 0, icuAsWardCases: 0 },
    percentagePointDifferences: { paConversion: 0, wardDenial: null, icuReclassification: 0 },
    label: 'variação observada',
  },
  pendingCompetences: ['2026-05-01'],
  voidCompetences: ['2026-04-01'],
};

function withComparisonState(state: PAAnalysis['comparison']['state']): PAAnalysis {
  return { ...baseAnalysis, comparison: { ...baseAnalysis.comparison, state } };
}

describe('componentes analíticos do PA', () => {
  it('mostra T0 fixo, competência excluída e adesão sem inferência local', () => {
    render(<T0StatusPanel analysis={baseAnalysis} />);

    expect(screen.getByRole('heading', { name: 'T0 fixo' })).toBeInTheDocument();
    expect(screen.getByText(/Competência do evento:/)).toBeInTheDocument();
    expect(screen.getAllByText('80.00%')).not.toHaveLength(0);
    expect(screen.getByText(/mês do T0 excluído/)).toBeInTheDocument();
  });

  it('mostra motivo de T0 pendente e bloqueia comparação quando adesão está indisponível', () => {
    const analysis: PAAnalysis = {
      ...baseAnalysis,
      t0: { ...baseAnalysis.t0, status: 'pending', pendingReason: 'completion_below_threshold', adherenceState: 'not_applicable', adherencePercentage: null, effectiveAt: null, fixedAt: null },
      comparison: { ...baseAnalysis.comparison, state: 't0_pending' },
    };
    render(<><T0StatusPanel analysis={analysis} /><ComparisonStatus analysis={analysis} /></>);

    expect(screen.getByRole('heading', { name: 'T0 pendente' })).toBeInTheDocument();
    expect(screen.getByText(/As conclusões atuais ainda não permitem fixar o T0/)).toBeInTheDocument();
    expect(screen.getByText('Comparação bloqueada')).toBeInTheDocument();
    expect(screen.getByText(/ficará disponível após a fixação do T0/)).toBeInTheDocument();
  });

  it.each([
    ['window_incomplete', /competências pendentes/],
    ['inactive_context', /contexto está inativo/],
  ] as const)('explica o estado de comparação %s', (state, body) => {
    render(<ComparisonStatus analysis={withComparisonState(state)} />);

    expect(screen.getByRole('status')).toHaveTextContent(body);
  });

  it('preserva zero nas métricas e diferencia taxa não aplicável de percentual zero', () => {
    render(<MetricSummary analysis={baseAnalysis} />);

    expect(screen.getAllByText('0')).not.toHaveLength(0);
    expect(screen.getAllByText('0.00%')).not.toHaveLength(0);
    expect(screen.getByText('Não aplicável')).toBeInTheDocument();
  });

  it('renderiza lacunas e anulações como estados próprios na tabela', () => {
    const analysis: PAAnalysis = {
      ...baseAnalysis,
      monthly: [{ ...baseAnalysis.monthly[0], availability: 'missing', paVisits: null }],
    };
    render(<AnalyticalTable analysis={analysis} />);

    expect(screen.getByText('Sem lançamento')).toBeInTheDocument();
    expect(screen.getByText('Pendentes:')).toBeInTheDocument();
    expect(screen.getByText('Anuladas:')).toBeInTheDocument();
    expect(screen.getByText('mai. de 2026')).toBeInTheDocument();
  });

  it('mantém os três gráficos e o marcador T0 no contrato visual', () => {
    render(<><VolumeChart analysis={baseAnalysis} /><RateCharts analysis={baseAnalysis} /></>);

    expect(screen.getByTestId('volume-chart')).toBeInTheDocument();
    expect(screen.getByTestId('rate-charts')).toBeInTheDocument();
    expect(screen.getByTestId('rate-chart-paConversion')).toBeInTheDocument();
    expect(screen.getByTestId('rate-chart-wardDenial')).toBeInTheDocument();
    expect(screen.getByTestId('rate-chart-icuReclassification')).toBeInTheDocument();
    expect(screen.getAllByText('T0')).not.toHaveLength(0);
  });
});
