import type {
  PAAnalysis,
  PAAnalysisWindowDays,
  PACampaign,
  PAChangedField,
  PACounters,
  PAEntry,
  PAEntryCorrection,
  PAEntryCreate,
  PAEntryFilters,
  PAEntryReopen,
  PAEntryVoid,
  PAHistoryFilters,
  PAInsurancePlan,
  PAInsurancePlanStatus,
  PAInsurancePlanStatusUpdate,
  PAListResponse,
  PAPercentagePointDifferences,
  PASector,
  PAVersion,
  PAVersionType,
  PAEntryStatus,
} from '@/types';
import { cacheInvalidatePrefix } from '@/lib/cache';
import { fetchApi } from './client';
import { buildQueryString } from './query';

interface RawCampaign {
  id: string;
  track_title: string;
  status: PACampaign['status'];
  is_active: boolean;
  has_history: boolean;
  has_t0: boolean;
}

interface RawSector {
  id: string;
  name: string;
  is_active: boolean;
  selection_sources: PASector['selectionSources'];
  has_history: boolean;
  has_t0: boolean;
}

interface RawInsurancePlan {
  id: string;
  display_name: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

interface RawInsurancePlanStatus {
  id: string;
  is_active: boolean;
  updated_at: string;
}

interface RawCounters {
  pa_visits: number;
  pa_originated_admissions: number;
  ward_originated_requests: number;
  ward_denials: number;
  icu_originated_requests: number;
  icu_as_ward_cases: number;
}

interface RawEntry extends RawCounters {
  entry_id: string;
  sector_id: string;
  insurance_plan_id: string;
  competence_month: string;
  current_version_id: string | null;
  status: PAEntryStatus;
  version_type: PAVersionType;
  reason?: string | null;
  created_by: string;
  created_by_name: string;
  created_at: string;
}

interface RawChangedField {
  field: string;
  previous_value: unknown;
  new_value: unknown;
}

interface RawVersion extends RawCounters {
  entry_id: string;
  version_id: string;
  version_type: PAVersionType;
  status: PAEntryStatus;
  sector_id: string;
  insurance_plan_id: string;
  competence_month: string;
  previous_version_id: string | null;
  reason?: string | null;
  created_by: string;
  created_by_name: string;
  created_at: string;
  changed_fields?: RawChangedField[];
}

interface RawRate {
  numerator: number | null;
  denominator: number | null;
  percentage: number | null;
  state: 'available' | 'not_applicable';
}

interface RawRates {
  pa_conversion: RawRate;
  ward_denial: RawRate;
  icu_reclassification: RawRate;
}

interface RawAnalysisMonthly {
  competence_month: string;
  availability: 'available' | 'missing' | 'void' | 'excluded';
  pa_visits: number | null;
  pa_originated_admissions: number | null;
  ward_originated_requests: number | null;
  ward_denials: number | null;
  icu_originated_requests: number | null;
  icu_as_ward_cases: number | null;
  rates: RawRates;
}

interface RawConsolidated extends RawCounters {
  rates: RawRates;
}

interface RawAnalysis {
  context: {
    campaign_id: string;
    sector_id: string;
    insurance_plan_id: string;
    window_days: PAAnalysisWindowDays;
    campaign_active: boolean;
    sector_active: boolean;
    insurance_plan_active: boolean;
  };
  t0: {
    status: 'fixed' | 'pending';
    pending_reason: 'no_eligible_doctors' | 'completion_below_threshold' | null;
    effective_at: string | null;
    fixed_at: string | null;
    eligible_count: number;
    completed_count: number;
    adherence_state: 'available' | 'not_applicable';
    adherence_percentage: number | null;
  };
  monthly: RawAnalysisMonthly[];
  comparison: {
    state: 'available' | 't0_pending' | 'window_incomplete' | 'inactive_context';
    before: { months: string[]; consolidated: RawConsolidated | null };
    after: { months: string[]; consolidated: RawConsolidated | null };
    absolute_differences: RawCounters | null;
    percentage_point_differences: {
      pa_conversion: number | null;
      ward_denial: number | null;
      icu_reclassification: number | null;
    } | null;
    label: string;
  };
  pending_competences: string[];
  void_competences: string[];
}

interface RawList<T> {
  items: T[];
  next_cursor?: string | null;
}

function mapCounters(raw: RawCounters): PACounters {
  return {
    paVisits: raw.pa_visits,
    paOriginatedAdmissions: raw.pa_originated_admissions,
    wardOriginatedRequests: raw.ward_originated_requests,
    wardDenials: raw.ward_denials,
    icuOriginatedRequests: raw.icu_originated_requests,
    icuAsWardCases: raw.icu_as_ward_cases,
  };
}

function mapChangedField(raw: RawChangedField): PAChangedField {
  return { field: raw.field, previousValue: raw.previous_value, newValue: raw.new_value };
}

function mapRate(raw: RawRate) {
  return {
    numerator: raw.numerator,
    denominator: raw.denominator,
    percentage: raw.percentage,
    state: raw.state,
  };
}

function mapRates(raw: RawRates) {
  return {
    paConversion: mapRate(raw.pa_conversion),
    wardDenial: mapRate(raw.ward_denial),
    icuReclassification: mapRate(raw.icu_reclassification),
  };
}

export function adaptPACampaign(raw: RawCampaign): PACampaign {
  return {
    id: raw.id,
    trackTitle: raw.track_title,
    status: raw.status,
    isActive: raw.is_active,
    hasHistory: raw.has_history,
    hasT0: raw.has_t0,
  };
}

export function adaptPASector(raw: RawSector): PASector {
  return {
    id: raw.id,
    name: raw.name,
    isActive: raw.is_active,
    selectionSources: raw.selection_sources,
    hasHistory: raw.has_history,
    hasT0: raw.has_t0,
  };
}

export function adaptPAInsurancePlan(raw: RawInsurancePlan): PAInsurancePlan {
  return {
    id: raw.id,
    displayName: raw.display_name,
    isActive: raw.is_active,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

export function adaptPAInsurancePlanStatus(raw: RawInsurancePlanStatus): PAInsurancePlanStatus {
  return { id: raw.id, isActive: raw.is_active, updatedAt: raw.updated_at };
}

export function adaptPAEntry(raw: RawEntry): PAEntry {
  return {
    ...mapCounters(raw),
    entryId: raw.entry_id,
    sectorId: raw.sector_id,
    insurancePlanId: raw.insurance_plan_id,
    competenceMonth: raw.competence_month,
    currentVersionId: raw.current_version_id,
    status: raw.status,
    versionType: raw.version_type,
    reason: raw.reason ?? null,
    createdBy: raw.created_by,
    createdByName: raw.created_by_name,
    createdAt: raw.created_at,
  };
}

export function adaptPAVersion(raw: RawVersion): PAVersion {
  return {
    ...mapCounters(raw),
    entryId: raw.entry_id,
    versionId: raw.version_id,
    versionType: raw.version_type,
    status: raw.status,
    sectorId: raw.sector_id,
    insurancePlanId: raw.insurance_plan_id,
    competenceMonth: raw.competence_month,
    previousVersionId: raw.previous_version_id,
    reason: raw.reason ?? null,
    createdBy: raw.created_by,
    createdByName: raw.created_by_name,
    createdAt: raw.created_at,
    changedFields: (raw.changed_fields ?? []).map(mapChangedField),
  };
}

function adaptConsolidated(raw: RawConsolidated) {
  return { ...mapCounters(raw), rates: mapRates(raw.rates) };
}

export function adaptPAAnalysis(raw: RawAnalysis): PAAnalysis {
  return {
    context: {
      campaignId: raw.context.campaign_id,
      sectorId: raw.context.sector_id,
      insurancePlanId: raw.context.insurance_plan_id,
      windowDays: raw.context.window_days,
      campaignActive: raw.context.campaign_active,
      sectorActive: raw.context.sector_active,
      insurancePlanActive: raw.context.insurance_plan_active,
    },
    t0: {
      status: raw.t0.status,
      pendingReason: raw.t0.pending_reason,
      effectiveAt: raw.t0.effective_at,
      fixedAt: raw.t0.fixed_at,
      eligibleCount: raw.t0.eligible_count,
      completedCount: raw.t0.completed_count,
      adherenceState: raw.t0.adherence_state,
      adherencePercentage: raw.t0.adherence_percentage,
    },
    monthly: raw.monthly.map((month) => ({
      competenceMonth: month.competence_month,
      availability: month.availability,
      paVisits: month.pa_visits,
      paOriginatedAdmissions: month.pa_originated_admissions,
      wardOriginatedRequests: month.ward_originated_requests,
      wardDenials: month.ward_denials,
      icuOriginatedRequests: month.icu_originated_requests,
      icuAsWardCases: month.icu_as_ward_cases,
      rates: mapRates(month.rates),
    })),
    comparison: {
      state: raw.comparison.state,
      before: {
        months: raw.comparison.before.months,
        consolidated: raw.comparison.before.consolidated
          ? adaptConsolidated(raw.comparison.before.consolidated)
          : null,
      },
      after: {
        months: raw.comparison.after.months,
        consolidated: raw.comparison.after.consolidated
          ? adaptConsolidated(raw.comparison.after.consolidated)
          : null,
      },
      absoluteDifferences: raw.comparison.absolute_differences
        ? mapCounters(raw.comparison.absolute_differences)
        : null,
      percentagePointDifferences: raw.comparison.percentage_point_differences
        ? ({
            paConversion: raw.comparison.percentage_point_differences.pa_conversion,
            wardDenial: raw.comparison.percentage_point_differences.ward_denial,
            icuReclassification: raw.comparison.percentage_point_differences.icu_reclassification,
          } satisfies PAPercentagePointDifferences)
        : null,
      label: raw.comparison.label,
    },
    pendingCompetences: raw.pending_competences,
    voidCompetences: raw.void_competences,
  };
}

function adaptList<T, U>(raw: RawList<T>, adapter: (value: T) => U): PAListResponse<U> {
  return { items: raw.items.map(adapter), nextCursor: raw.next_cursor ?? null };
}

const PA_TIMEOUT = 30_000;
const mutationOptions: RequestInit & { timeoutMs: number; skipIdempotencyKey: boolean } = {
  timeoutMs: PA_TIMEOUT,
  skipIdempotencyKey: true,
};

function invalidatePAData(prefixes: string[]): void {
  prefixes.forEach((prefix) => cacheInvalidatePrefix(`${prefix}:`));
}

function entryPayload(payload: PACounters): RawCounters {
  return {
    pa_visits: payload.paVisits,
    pa_originated_admissions: payload.paOriginatedAdmissions,
    ward_originated_requests: payload.wardOriginatedRequests,
    ward_denials: payload.wardDenials,
    icu_originated_requests: payload.icuOriginatedRequests,
    icu_as_ward_cases: payload.icuAsWardCases,
  };
}

export const paResultsApi = {
  async listCampaigns(includeInactive = false): Promise<PAListResponse<PACampaign>> {
    const raw = await fetchApi<RawList<RawCampaign>>(
      `/api/manager/pa-results/campaigns${buildQueryString({ include_inactive: includeInactive })}`,
      { timeoutMs: PA_TIMEOUT }
    );
    return adaptList(raw, adaptPACampaign);
  },

  async listSectors(campaignId: string, includeInactive = false): Promise<PAListResponse<PASector>> {
    const raw = await fetchApi<RawList<RawSector>>(
      `/api/manager/pa-results/sectors${buildQueryString({ campaign_id: campaignId, include_inactive: includeInactive })}`,
      { timeoutMs: PA_TIMEOUT }
    );
    return adaptList(raw, adaptPASector);
  },

  async listInsurancePlans(includeInactive = false): Promise<PAInsurancePlan[]> {
    const raw = await fetchApi<{ items: RawInsurancePlan[] }>(
      `/api/manager/pa-results/insurance-plans${buildQueryString({ include_inactive: includeInactive })}`,
      { timeoutMs: PA_TIMEOUT }
    );
    return raw.items.map(adaptPAInsurancePlan);
  },

  async createInsurancePlan(displayName: string): Promise<PAInsurancePlan> {
    const raw = await fetchApi<RawInsurancePlan>('/api/manager/pa-results/insurance-plans', {
      ...mutationOptions,
      method: 'POST',
      body: JSON.stringify({ display_name: displayName }),
    });
    invalidatePAData(['pa-insurance-plans']);
    return adaptPAInsurancePlan(raw);
  },

  async updateInsurancePlanStatus(
    planId: string,
    payload: PAInsurancePlanStatusUpdate
  ): Promise<PAInsurancePlanStatus> {
    const raw = await fetchApi<RawInsurancePlanStatus>(
      `/api/manager/pa-results/insurance-plans/${planId}/status`,
      {
        ...mutationOptions,
        method: 'PATCH',
        body: JSON.stringify({
          is_active: payload.isActive,
          campaign_id: payload.campaignId ?? undefined,
          sector_id: payload.sectorId ?? undefined,
          reason: payload.reason,
        }),
      }
    );
    invalidatePAData(['pa-insurance-plans']);
    return adaptPAInsurancePlanStatus(raw);
  },

  async listEntries(filters: PAEntryFilters = {}): Promise<PAListResponse<PAEntry>> {
    const raw = await fetchApi<RawList<RawEntry>>(
      `/api/manager/pa-results/entries${buildQueryString({
        cursor: filters.cursor,
        limit: filters.limit,
        sector_id: filters.sectorId,
        insurance_plan_id: filters.insurancePlanId,
        competence_from: filters.competenceFrom,
        competence_to: filters.competenceTo,
        include_void: filters.includeVoid,
      })}`,
      { timeoutMs: PA_TIMEOUT }
    );
    return adaptList(raw, adaptPAEntry);
  },

  async createEntry(payload: PAEntryCreate): Promise<PAVersion> {
    const raw = await fetchApi<RawVersion>('/api/manager/pa-results/entries', {
      ...mutationOptions,
      method: 'POST',
      body: JSON.stringify({
        ...entryPayload(payload),
        sector_id: payload.sectorId,
        competence_month: payload.competenceMonth,
        insurance_plan_id: payload.insurancePlanId,
      }),
    });
    invalidatePAData(['pa-entries', 'pa-history', 'pa-analysis']);
    return adaptPAVersion(raw);
  },

  async correctEntry(entryId: string, payload: PAEntryCorrection): Promise<PAVersion> {
    const raw = await fetchApi<RawVersion>(`/api/manager/pa-results/entries/${entryId}/correction`, {
      ...mutationOptions,
      method: 'POST',
      body: JSON.stringify({ ...entryPayload(payload), expected_version_id: payload.expectedVersionId, reason: payload.reason }),
    });
    invalidatePAData(['pa-entries', 'pa-history', 'pa-analysis']);
    return adaptPAVersion(raw);
  },

  async voidEntry(entryId: string, payload: PAEntryVoid): Promise<PAVersion> {
    const raw = await fetchApi<RawVersion>(`/api/manager/pa-results/entries/${entryId}/void`, {
      ...mutationOptions,
      method: 'POST',
      body: JSON.stringify({ expected_version_id: payload.expectedVersionId, reason: payload.reason }),
    });
    invalidatePAData(['pa-entries', 'pa-history', 'pa-analysis']);
    return adaptPAVersion(raw);
  },

  async reopenEntry(entryId: string, payload: PAEntryReopen): Promise<PAVersion> {
    const raw = await fetchApi<RawVersion>(`/api/manager/pa-results/entries/${entryId}/reopen`, {
      ...mutationOptions,
      method: 'POST',
      body: JSON.stringify({ ...entryPayload(payload), expected_version_id: payload.expectedVersionId, reason: payload.reason }),
    });
    invalidatePAData(['pa-entries', 'pa-history', 'pa-analysis']);
    return adaptPAVersion(raw);
  },

  async listHistory(filters: PAHistoryFilters): Promise<PAListResponse<PAVersion>> {
    const raw = await fetchApi<RawList<RawVersion>>(
      `/api/manager/pa-results/history${buildQueryString({
        sector_id: filters.sectorId,
        insurance_plan_id: filters.insurancePlanId,
        competence_month: filters.competenceMonth,
        version_type: filters.versionType,
        status: filters.status,
        entry_id: filters.entryId,
        version_id: filters.versionId,
        cursor: filters.cursor,
        limit: filters.limit,
      })}`,
      { timeoutMs: PA_TIMEOUT }
    );
    return adaptList(raw, adaptPAVersion);
  },

  async getAnalysis(
    campaignId: string,
    sectorId: string,
    insurancePlanId: string,
    windowDays: PAAnalysisWindowDays
  ): Promise<PAAnalysis> {
    const raw = await fetchApi<RawAnalysis>(
      `/api/manager/pa-results/analysis${buildQueryString({ campaign_id: campaignId, sector_id: sectorId, insurance_plan_id: insurancePlanId, window_days: windowDays })}`,
      { timeoutMs: PA_TIMEOUT }
    );
    return adaptPAAnalysis(raw);
  },
};
