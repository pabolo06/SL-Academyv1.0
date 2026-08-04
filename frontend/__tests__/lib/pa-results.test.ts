import { adaptPAAnalysis, adaptPAEntry, adaptPAVersion } from '@/lib/api/pa-results';

describe('PA Results adapters', () => {
  it('converts context lists and preserves inactive/history flags', async () => {
    const { adaptPACampaign, adaptPASector, adaptPAInsurancePlan } = await import('@/lib/api/pa-results');
    expect(adaptPACampaign({ id: 'c1', track_title: 'Trilha PA', status: 'archived', is_active: false, has_history: true, has_t0: false })).toEqual({
      id: 'c1', trackTitle: 'Trilha PA', status: 'archived', isActive: false, hasHistory: true, hasT0: false,
    });
    expect(adaptPASector({ id: 's1', name: 'UTI', is_active: false, selection_sources: ['history'], has_history: true, has_t0: false }).selectionSources).toEqual(['history']);
    expect(adaptPAInsurancePlan({ id: 'p1', display_name: '  SUS  ', is_active: true, created_at: '2026-01-01', updated_at: '2026-01-02' }).displayName).toBe('  SUS  ');
  });

  it('preserves zero, null, author name and changed fields', () => {
    expect(adaptPAEntry({
      entry_id: 'e1', sector_id: 's1', insurance_plan_id: 'p1', competence_month: '2026-06-01', current_version_id: 'v1', status: 'active', version_type: 'initial',
      pa_visits: 0, pa_originated_admissions: 0, ward_originated_requests: 3, ward_denials: 0, icu_originated_requests: 0, icu_as_ward_cases: 0, reason: null, created_by: 'u1', created_by_name: 'Gestor', created_at: '2026-06-03',
    })).toMatchObject({ paVisits: 0, wardOriginatedRequests: 3, createdBy: 'u1', createdByName: 'Gestor', reason: null });
    expect(adaptPAVersion({
      entry_id: 'e1', version_id: 'v2', previous_version_id: 'v1', sector_id: 's1', insurance_plan_id: 'p1', competence_month: '2026-06-01', status: 'active', version_type: 'correction',
      pa_visits: 10, pa_originated_admissions: 2, ward_originated_requests: 4, ward_denials: 1, icu_originated_requests: 2, icu_as_ward_cases: 0, reason: 'Ajuste', created_by: 'u1', created_by_name: 'Gestor', created_at: '2026-06-04', changed_fields: [{ field: 'pa_visits', previous_value: 0, new_value: 10 }],
    }).changedFields).toEqual([{ field: 'pa_visits', previousValue: 0, newValue: 10 }]);
  });

  it('maps analysis states without inferring percentages locally', () => {
    const raw = {
      context: { campaign_id: 'c1', sector_id: 's1', insurance_plan_id: 'p1', window_days: 90 as const, campaign_active: true, sector_active: true, insurance_plan_active: true },
      t0: { status: 'pending' as const, pending_reason: 'no_eligible_doctors' as const, effective_at: null, fixed_at: null, eligible_count: 0, completed_count: 0, adherence_state: 'not_applicable' as const, adherence_percentage: null },
      monthly: [{ competence_month: '2026-06-01', availability: 'available' as const, pa_visits: 0, pa_originated_admissions: 0, ward_originated_requests: 0, ward_denials: 0, icu_originated_requests: 0, icu_as_ward_cases: 0, rates: { pa_conversion: { numerator: 0, denominator: 0, percentage: null, state: 'not_applicable' as const }, ward_denial: { numerator: 0, denominator: 0, percentage: null, state: 'not_applicable' as const }, icu_reclassification: { numerator: 0, denominator: 0, percentage: null, state: 'not_applicable' as const } } }],
      comparison: { state: 't0_pending' as const, before: { months: [], consolidated: null }, after: { months: [], consolidated: null }, absolute_differences: null, percentage_point_differences: null, label: 'variação observada' },
      pending_competences: ['2026-05-01'], void_competences: [],
    };
    expect(adaptPAAnalysis(raw)).toMatchObject({ t0: { pendingReason: 'no_eligible_doctors', adherencePercentage: null }, comparison: { state: 't0_pending' }, pendingCompetences: ['2026-05-01'] });
  });
});
