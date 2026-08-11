jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>,
}));

jest.mock('next/navigation', () => ({
  useRouter: jest.fn(),
  usePathname: jest.fn(),
  useSearchParams: jest.fn(),
}));

jest.mock('@/lib/hooks/usePAData', () => ({
  usePACampaigns: jest.fn(),
  usePASectors: jest.fn(),
  usePAInsurancePlans: jest.fn(),
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { usePACampaigns, usePAInsurancePlans, usePASectors } from '@/lib/hooks/usePAData';
import { PAResultsShell, usePAContextQuery } from '@/components/pa-results/PAResultsShell';

const mockedRouter = {
  replace: jest.fn(),
  push: jest.fn(),
  back: jest.fn(),
  forward: jest.fn(),
  refresh: jest.fn(),
  prefetch: jest.fn(),
};
const mockedUseSearchParams = jest.mocked(useSearchParams);
const mockedUsePathname = jest.mocked(usePathname);
const mockedUseRouter = jest.mocked(useRouter);
const mockedCampaigns = jest.mocked(usePACampaigns);
const mockedSectors = jest.mocked(usePASectors);
const mockedPlans = jest.mocked(usePAInsurancePlans);

beforeEach(() => {
  jest.clearAllMocks();
  mockedUseRouter.mockReturnValue(mockedRouter);
  mockedUsePathname.mockReturnValue('/manager/pa-results');
  mockedUseSearchParams.mockReturnValue(new URLSearchParams('campaign_id=c1&sector_id=s1&insurance_plan_id=p1&window_days=60') as never);
  mockedCampaigns.mockReturnValue({ campaigns: [
    { id: 'c1', trackTitle: 'Campanha 1', status: 'active', isActive: true, hasHistory: false, hasT0: false },
    { id: 'c2', trackTitle: 'Campanha 2', status: 'active', isActive: true, hasHistory: false, hasT0: false },
  ], isLoading: false, error: undefined } as never);
  mockedSectors.mockReturnValue({ sectors: [{ id: 's1', name: 'UTI', isActive: true, selectionSources: ['effective_scope'], hasHistory: false, hasT0: false }], isLoading: false, error: undefined } as never);
  mockedPlans.mockReturnValue({ plans: [{ id: 'p1', displayName: 'SUS', isActive: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' }], isLoading: false, error: undefined } as never);
});

describe('PAResultsShell e query string', () => {
  it('preserva o contexto completo nos quatro links locais', () => {
    render(<PAResultsShell><p>conteúdo</p></PAResultsShell>);

    expect(screen.getByRole('link', { name: /Painel/ })).toHaveAttribute('href', '/manager/pa-results?campaign_id=c1&sector_id=s1&insurance_plan_id=p1&window_days=60');
    expect(screen.getByRole('link', { name: /Lançamentos/ })).toHaveAttribute('href', expect.stringContaining('campaign_id=c1'));
    expect(screen.getByRole('link', { name: /Histórico/ })).toHaveAttribute('href', expect.stringContaining('window_days=60'));
    expect(screen.getByRole('link', { name: /Convênios/ })).toHaveAttribute('href', expect.stringContaining('insurance_plan_id=p1'));
  });

  it('limpa o setor ao trocar campanha e mantém os demais parâmetros', () => {
    render(<PAResultsShell><p>conteúdo</p></PAResultsShell>);

    fireEvent.change(screen.getByLabelText('Trilha'), { target: { value: 'c2' } });

    expect(mockedRouter.replace).toHaveBeenCalledWith(
      '/manager/pa-results?campaign_id=c2&insurance_plan_id=p1&window_days=60',
      { scroll: false },
    );
  });

  it('expõe alerta quando uma fonte de opções falha', () => {
    mockedPlans.mockReturnValue({ plans: [], isLoading: false, error: new Error('offline') } as never);
    render(<PAResultsShell><p>conteúdo</p></PAResultsShell>);

    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível carregar uma opção');
  });

  it('orienta o gestor quando não há trilha ativa elegível', () => {
    mockedCampaigns.mockReturnValue({ campaigns: [], isLoading: false, error: undefined } as never);

    render(<PAResultsShell><p>conteúdo</p></PAResultsShell>);

    expect(screen.getByText('Nenhuma trilha ativa está disponível para este painel.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Gerenciar trilhas' })).toHaveAttribute('href', '/manager/tracks');
  });
});

describe('usePAContextQuery', () => {
  it('normaliza janela inválida para 90 e atualiza a URL sem contexto vazio', () => {
    mockedUseSearchParams.mockReturnValue(new URLSearchParams('campaign_id=c1&window_days=999') as never);
    const Test = () => {
      const { context, updateContext } = usePAContextQuery();
      return <button type="button" onClick={() => updateContext({ campaignId: '', windowDays: 30 })}>{JSON.stringify(context)}</button>;
    };
    render(<Test />);

    expect(screen.getByRole('button')).toHaveTextContent('"windowDays":90');
    fireEvent.click(screen.getByRole('button'));
    expect(mockedRouter.replace).toHaveBeenCalledWith('/manager/pa-results?window_days=30', { scroll: false });
  });
});
