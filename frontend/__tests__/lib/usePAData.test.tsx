jest.mock('swr', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: jest.fn(),
}));

jest.mock('@/lib/hooks/useManagerData', () => ({
  invalidateManagerSWR: jest.fn(),
}));

jest.mock('@/lib/api', () => ({
  paResultsApi: {
    listCampaigns: jest.fn(),
    listSectors: jest.fn(),
    listInsurancePlans: jest.fn(),
    createInsurancePlan: jest.fn(),
    updateInsurancePlanStatus: jest.fn(),
    listEntries: jest.fn(),
    createEntry: jest.fn(),
    correctEntry: jest.fn(),
    voidEntry: jest.fn(),
    reopenEntry: jest.fn(),
    listHistory: jest.fn(),
    getAnalysis: jest.fn(),
  },
}));

import { renderHook, act } from '@testing-library/react';
import useSWR from 'swr';
import { paResultsApi } from '@/lib/api';
import { invalidateManagerSWR } from '@/lib/hooks/useManagerData';
import { useAuth } from '@/lib/hooks/useAuth';
import {
  usePAAnalysis,
  usePAEntries,
  usePAHistory,
  usePAInsurancePlans,
  usePACampaigns,
  usePASectors,
} from '@/lib/hooks/usePAData';

const mockedUseSWR = jest.mocked(useSWR);
const mockedUseAuth = jest.mocked(useAuth);
const mockedInvalidateManagerSWR = jest.mocked(invalidateManagerSWR);
const mockedApi = jest.mocked(paResultsApi);

const mutate = jest.fn().mockResolvedValue(undefined);
const swrResult = {
  data: undefined,
  error: undefined,
  isLoading: false,
  isValidating: false,
  mutate,
};

let capturedKey: unknown;

beforeEach(() => {
  jest.clearAllMocks();
  mockedUseAuth.mockReturnValue({
    user: { id: 'manager-1', hospital_id: 'hospital-1', role: 'manager', email: 'manager@example.test' },
    loading: false,
    initializing: false,
    error: null,
    isManager: true,
    isDoctor: false,
    isLoading: false,
    isAuthenticated: true,
    logout: jest.fn(),
    updateDisplayName: jest.fn(),
    refresh: jest.fn(),
  } as unknown as ReturnType<typeof useAuth>);
  mockedUseSWR.mockImplementation(((key: unknown, fetcher: () => Promise<unknown>) => {
    capturedKey = key;
    void fetcher;
    return swrResult;
  }) as unknown as typeof mockedUseSWR);
});

describe('hooks SWR de Resultados do PA', () => {
  it('escopa a chave de campanhas ao hospital e usuário manager', () => {
    renderHook(() => usePACampaigns(true));

    expect(capturedKey).toEqual(['pa-campaigns', 'hospital-1:manager-1', true]);
  });

  it('não cria chave nem dispara fetch para usuário doctor', async () => {
    mockedUseAuth.mockReturnValue({
      user: { id: 'doctor-1', hospital_id: 'hospital-1', role: 'doctor', email: 'doctor@example.test' },
      loading: false,
      initializing: false,
      error: null,
      isManager: false,
      isDoctor: true,
      isLoading: false,
      isAuthenticated: true,
      logout: jest.fn(),
      updateDisplayName: jest.fn(),
      refresh: jest.fn(),
    } as unknown as ReturnType<typeof useAuth>);

    renderHook(() => usePACampaigns());

    expect(capturedKey).toBeNull();
    expect(mockedApi.listCampaigns).not.toHaveBeenCalled();
  });

  it('só habilita análise quando campanha, setor e convênio estão completos', () => {
    const { result } = renderHook(() => usePAAnalysis('campaign-1', 'sector-1', 'plan-1', 90));
    expect(capturedKey).toEqual(['pa-analysis', 'hospital-1:manager-1', 'campaign-1', 'sector-1', 'plan-1', 90]);
    expect(result.current.analysis).toBeUndefined();

    renderHook(() => usePAAnalysis('campaign-1', null, 'plan-1', 90));
    expect(capturedKey).toBeNull();
  });

  it('inclui todos os filtros na chave de histórico e de entradas', () => {
    const historyFilters = { sectorId: 'sector-1', insurancePlanId: 'plan-1', versionType: 'correction' as const, status: 'active' as const, cursor: 'cursor-1' };
    renderHook(() => usePAHistory(historyFilters));
    expect(capturedKey).toEqual(['pa-history', 'hospital-1:manager-1', historyFilters]);

    const entryFilters = { sectorId: 'sector-1', insurancePlanId: 'plan-1', includeVoid: true, competenceFrom: '2026-01-01' };
    renderHook(() => usePAEntries(entryFilters));
    expect(capturedKey).toEqual(['pa-entries', 'hospital-1:manager-1', entryFilters]);
  });

  it('não habilita histórico ou entradas sem o contexto mínimo', () => {
    renderHook(() => usePAHistory(null));
    expect(capturedKey).toBeNull();

    renderHook(() => usePAEntries({ sectorId: 'sector-1' }));
    expect(capturedKey).toBeNull();
  });

  it('usa o campaignId na chave de setores e preserva includeInactive', () => {
    renderHook(() => usePASectors('campaign-1', true));

    expect(capturedKey).toEqual(['pa-sectors', 'hospital-1:manager-1', 'campaign-1', true]);
  });

  it('invalida as três leituras afetadas depois de criar uma entrada', async () => {
    const version = { versionId: 'version-1' };
    mockedApi.createEntry.mockResolvedValue(version as never);
    const { result } = renderHook(() => usePAEntries({ sectorId: 'sector-1', insurancePlanId: 'plan-1' }));

    await act(async () => {
      await result.current.createEntry({
        paVisits: 1,
        paOriginatedAdmissions: 2,
        wardOriginatedRequests: 3,
        wardDenials: 4,
        icuOriginatedRequests: 5,
        icuAsWardCases: 6,
        sectorId: 'sector-1',
        competenceMonth: '2026-06-01',
        insurancePlanId: 'plan-1',
      });
    });

    expect(mockedInvalidateManagerSWR).toHaveBeenCalledWith(['pa-entries', 'pa-history', 'pa-analysis']);
    expect(mutate).toHaveBeenCalled();
  });

  it('invalida somente campanhas de convênios depois de criar um plano', async () => {
    const plan = { id: 'plan-1', displayName: 'SUS' };
    mockedApi.createInsurancePlan.mockResolvedValue(plan as never);
    const { result } = renderHook(() => usePAInsurancePlans(true));

    await act(async () => {
      await result.current.createInsurancePlan('SUS');
    });

    expect(mockedInvalidateManagerSWR).toHaveBeenCalledWith(['pa-insurance-plans']);
    expect(mutate).toHaveBeenCalled();
  });
});
