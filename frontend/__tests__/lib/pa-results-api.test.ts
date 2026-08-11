jest.mock('@/lib/api/client', () => ({
  fetchApi: jest.fn(),
}));

jest.mock('@/lib/cache', () => ({
  cacheInvalidatePrefix: jest.fn(),
}));

import { cacheInvalidatePrefix } from '@/lib/cache';
import { fetchApi } from '@/lib/api/client';
import {
  adaptPAAnalysis,
  adaptPAEntry,
  adaptPAVersion,
  paResultsApi,
} from '@/lib/api/pa-results';

const mockedFetchApi = jest.mocked(fetchApi);
const mockedCacheInvalidatePrefix = jest.mocked(cacheInvalidatePrefix);

const rawVersion = {
  entry_id: 'entry-1',
  version_id: 'version-2',
  previous_version_id: 'version-1',
  sector_id: 'sector-1',
  insurance_plan_id: 'plan-1',
  competence_month: '2026-06-01',
  status: 'active' as const,
  version_type: 'correction' as const,
  pa_visits: 10,
  pa_originated_admissions: 0,
  ward_originated_requests: 4,
  ward_denials: 1,
  icu_originated_requests: 2,
  icu_as_ward_cases: 0,
  reason: 'Ajuste operacional',
  created_by: 'manager-1',
  created_by_name: 'Gestor Operacional <manager@example.test>',
  created_at: '2026-06-03T12:00:00Z',
  changed_fields: [{ field: 'pa_visits', previous_value: 8, new_value: 10 }],
};

const rawAnalysis = {
  context: {
    campaign_id: 'campaign-1',
    sector_id: 'sector-1',
    insurance_plan_id: 'plan-1',
    window_days: 60 as const,
    campaign_active: false,
    sector_active: true,
    insurance_plan_active: false,
  },
  t0: {
    status: 'fixed' as const,
    pending_reason: null,
    effective_at: '2026-03-15T12:00:00Z',
    fixed_at: '2026-03-16T12:00:00Z',
    eligible_count: 10,
    completed_count: 8,
    adherence_state: 'available' as const,
    adherence_percentage: 80,
  },
  monthly: [
    {
      competence_month: '2026-03-01',
      availability: 'excluded' as const,
      pa_visits: null,
      pa_originated_admissions: 0,
      ward_originated_requests: null,
      ward_denials: null,
      icu_originated_requests: null,
      icu_as_ward_cases: 0,
      rates: {
        pa_conversion: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' as const },
        ward_denial: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' as const },
        icu_reclassification: { numerator: null, denominator: null, percentage: null, state: 'not_applicable' as const },
      },
    },
  ],
  comparison: {
    state: 'inactive_context' as const,
    before: { months: ['2026-02-01'], consolidated: null },
    after: { months: [], consolidated: null },
    absolute_differences: null,
    percentage_point_differences: null,
    label: 'consulta histórica',
  },
  pending_competences: ['2026-05-01'],
  void_competences: ['2026-04-01'],
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('adapters de Resultados do PA', () => {
  it('converte todos os campos snake_case de uma análise sem substituir null por zero', () => {
    const analysis = adaptPAAnalysis(rawAnalysis);

    expect(analysis).toMatchObject({
      context: {
        campaignId: 'campaign-1',
        windowDays: 60,
        campaignActive: false,
        insurancePlanActive: false,
      },
      t0: { effectiveAt: '2026-03-15T12:00:00Z', adherencePercentage: 80 },
      comparison: { state: 'inactive_context', label: 'consulta histórica' },
      pendingCompetences: ['2026-05-01'],
      voidCompetences: ['2026-04-01'],
    });
    expect(analysis.monthly[0].paVisits).toBeNull();
    expect(analysis.monthly[0].rates.paConversion.percentage).toBeNull();
  });

  it('preserva zeros, null, autoria e campos alterados em entradas e versões', () => {
    const entry = adaptPAEntry({
      entry_id: 'entry-1',
      sector_id: 'sector-1',
      insurance_plan_id: 'plan-1',
      competence_month: '2026-06-01',
      current_version_id: null,
      status: 'void',
      version_type: 'void',
      pa_visits: 0,
      pa_originated_admissions: 0,
      ward_originated_requests: 3,
      ward_denials: 0,
      icu_originated_requests: 0,
      icu_as_ward_cases: 0,
      reason: undefined,
      created_by: 'manager-1',
      created_by_name: 'Gestor <manager@example.test>',
      created_at: '2026-06-03T12:00:00Z',
    });
    const version = adaptPAVersion(rawVersion);

    expect(entry).toMatchObject({ paVisits: 0, paOriginatedAdmissions: 0, currentVersionId: null, reason: null });
    expect(entry.createdByName).toBe('Gestor <manager@example.test>');
    expect(version.changedFields).toEqual([{ field: 'pa_visits', previousValue: 8, newValue: 10 }]);
  });
});

describe('cliente de Resultados do PA', () => {
  it('envia todos os filtros de entradas e adapta a paginação', async () => {
    mockedFetchApi.mockResolvedValue({ items: [], next_cursor: 'next-entry' });

    const result = await paResultsApi.listEntries({
      cursor: 'cursor-1',
      limit: 25,
      sectorId: 'sector-1',
      insurancePlanId: 'plan-1',
      competenceFrom: '2026-01-01',
      competenceTo: '2026-06-01',
      includeVoid: true,
    });

    expect(mockedFetchApi).toHaveBeenCalledWith(
      '/api/manager/pa-results/entries?cursor=cursor-1&limit=25&sector_id=sector-1&insurance_plan_id=plan-1&competence_from=2026-01-01&competence_to=2026-06-01&include_void=true',
      { timeoutMs: 30_000 },
    );
    expect(result).toEqual({ items: [], nextCursor: 'next-entry' });
  });

  it('envia todos os filtros de histórico', async () => {
    mockedFetchApi.mockResolvedValue({ items: [], next_cursor: null });

    await paResultsApi.listHistory({
      sectorId: 'sector-1',
      insurancePlanId: 'plan-1',
      competenceMonth: '2026-06-01',
      versionType: 'correction',
      status: 'active',
      entryId: 'entry-1',
      versionId: 'version-2',
      cursor: 'cursor-2',
      limit: 10,
    });

    expect(mockedFetchApi).toHaveBeenCalledWith(
      '/api/manager/pa-results/history?sector_id=sector-1&insurance_plan_id=plan-1&competence_month=2026-06-01&version_type=correction&status=active&entry_id=entry-1&version_id=version-2&cursor=cursor-2&limit=10',
      { timeoutMs: 30_000 },
    );
  });

  it('só consulta análise quando o contrato fornece o contexto completo', async () => {
    mockedFetchApi.mockResolvedValue(rawAnalysis);

    const result = await paResultsApi.getAnalysis('campaign-1', 'sector-1', 'plan-1', 90);

    expect(mockedFetchApi).toHaveBeenCalledWith(
      '/api/manager/pa-results/analysis?campaign_id=campaign-1&sector_id=sector-1&insurance_plan_id=plan-1&window_days=90',
      { timeoutMs: 30_000 },
    );
    expect(result.context.windowDays).toBe(60);
  });

  it.each([
    ['createEntry', () => paResultsApi.createEntry({ paVisits: 1, paOriginatedAdmissions: 2, wardOriginatedRequests: 3, wardDenials: 4, icuOriginatedRequests: 5, icuAsWardCases: 6, sectorId: 'sector-1', competenceMonth: '2026-06-01', insurancePlanId: 'plan-1' })],
    ['correctEntry', () => paResultsApi.correctEntry('entry-1', { paVisits: 1, paOriginatedAdmissions: 2, wardOriginatedRequests: 3, wardDenials: 4, icuOriginatedRequests: 5, icuAsWardCases: 6, expectedVersionId: 'version-1', reason: 'corrigir' })],
    ['voidEntry', () => paResultsApi.voidEntry('entry-1', { expectedVersionId: 'version-1', reason: 'anular' })],
    ['reopenEntry', () => paResultsApi.reopenEntry('entry-1', { paVisits: 1, paOriginatedAdmissions: 2, wardOriginatedRequests: 3, wardDenials: 4, icuOriginatedRequests: 5, icuAsWardCases: 6, expectedVersionId: 'version-1', reason: 'reabrir' })],
  ])('invalida somente as chaves PA após %s', async (_name, action) => {
    mockedFetchApi.mockResolvedValue(rawVersion);

    await action();

    expect(mockedCacheInvalidatePrefix).toHaveBeenCalledTimes(3);
    expect(mockedCacheInvalidatePrefix).toHaveBeenCalledWith('pa-entries:');
    expect(mockedCacheInvalidatePrefix).toHaveBeenCalledWith('pa-history:');
    expect(mockedCacheInvalidatePrefix).toHaveBeenCalledWith('pa-analysis:');
    expect(mockedFetchApi).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ skipIdempotencyKey: true }));
  });

  it('envia o contexto de reativação e mantém a opção de idempotência interna', async () => {
    mockedFetchApi.mockResolvedValue({ id: 'plan-1', is_active: true, updated_at: '2026-06-04T12:00:00Z' });

    await paResultsApi.updateInsurancePlanStatus('plan-1', {
      isActive: true,
      campaignId: 'campaign-1',
      sectorId: 'sector-1',
      reason: 'Contexto reativado',
    });

    expect(mockedFetchApi).toHaveBeenCalledWith(
      '/api/manager/pa-results/insurance-plans/plan-1/status',
      expect.objectContaining({
        method: 'PATCH',
        skipIdempotencyKey: true,
        body: JSON.stringify({ is_active: true, campaign_id: 'campaign-1', sector_id: 'sector-1', reason: 'Contexto reativado' }),
      }),
    );
    expect(mockedCacheInvalidatePrefix).toHaveBeenCalledWith('pa-insurance-plans:');
  });
});
