'use client';

import useSWR from 'swr';
import type {
  PAAnalysis,
  PAAnalysisWindowDays,
  PACampaign,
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
  PASector,
  PAVersion,
} from '@/types';
import { paResultsApi } from '@/lib/api';
import { invalidateManagerSWR } from './useManagerData';
import { useAuth } from './useAuth';

const swrConfig = {
  revalidateOnFocus: false,
  revalidateOnReconnect: true,
  errorRetryCount: 2,
  dedupingInterval: 60_000,
};

type PAKey = readonly [string, ...unknown[]];

function useManagerSessionKey(): string | null {
  const { user } = useAuth();
  return user?.role === 'manager' ? `${user.hospital_id}:${user.id}` : null;
}

export function usePACampaigns(includeInactive = false) {
  const sessionKey = useManagerSessionKey();
  const key: PAKey | null = sessionKey ? ['pa-campaigns', sessionKey, includeInactive] : null;
  const result = useSWR<PAListResponse<PACampaign>>(
    key,
    () => paResultsApi.listCampaigns(includeInactive),
    swrConfig
  );
  return { campaigns: result.data?.items ?? [], nextCursor: result.data?.nextCursor ?? null, ...result, refresh: result.mutate };
}

export function usePASectors(campaignId: string | null, includeInactive = false) {
  const sessionKey = useManagerSessionKey();
  const key: PAKey | null = sessionKey && campaignId ? ['pa-sectors', sessionKey, campaignId, includeInactive] : null;
  const result = useSWR<PAListResponse<PASector>>(
    key,
    () => paResultsApi.listSectors(campaignId!, includeInactive),
    swrConfig
  );
  return { sectors: result.data?.items ?? [], nextCursor: result.data?.nextCursor ?? null, ...result, refresh: result.mutate };
}

export function usePAInsurancePlans(includeInactive = false) {
  const sessionKey = useManagerSessionKey();
  const key: PAKey | null = sessionKey ? ['pa-insurance-plans', sessionKey, includeInactive] : null;
  const result = useSWR<PAInsurancePlan[]>(
    key,
    () => paResultsApi.listInsurancePlans(includeInactive),
    swrConfig
  );

  async function createInsurancePlan(displayName: string): Promise<PAInsurancePlan> {
    const plan = await paResultsApi.createInsurancePlan(displayName);
    await invalidateManagerSWR(['pa-insurance-plans']);
    await result.mutate();
    return plan;
  }

  async function updateInsurancePlanStatus(
    planId: string,
    payload: PAInsurancePlanStatusUpdate
  ): Promise<PAInsurancePlanStatus> {
    const status = await paResultsApi.updateInsurancePlanStatus(planId, payload);
    await invalidateManagerSWR(['pa-insurance-plans']);
    await result.mutate();
    return status;
  }

  return { plans: result.data ?? [], ...result, refresh: result.mutate, createInsurancePlan, updateInsurancePlanStatus };
}

export function usePAEntries(filters: PAEntryFilters = {}) {
  const sessionKey = useManagerSessionKey();
  const hasContext = Boolean(filters.sectorId && filters.insurancePlanId);
  const key: PAKey | null = sessionKey && hasContext ? ['pa-entries', sessionKey, filters] : null;
  const result = useSWR<PAListResponse<PAEntry>>(
    key,
    () => paResultsApi.listEntries(filters),
    swrConfig
  );

  async function createEntry(payload: PAEntryCreate): Promise<PAVersion> {
    const version = await paResultsApi.createEntry(payload);
    await invalidateManagerSWR(['pa-entries', 'pa-history', 'pa-analysis']);
    await result.mutate();
    return version;
  }

  async function correctEntry(entryId: string, payload: PAEntryCorrection): Promise<PAVersion> {
    const version = await paResultsApi.correctEntry(entryId, payload);
    await invalidateManagerSWR(['pa-entries', 'pa-history', 'pa-analysis']);
    await result.mutate();
    return version;
  }

  async function voidEntry(entryId: string, payload: PAEntryVoid): Promise<PAVersion> {
    const version = await paResultsApi.voidEntry(entryId, payload);
    await invalidateManagerSWR(['pa-entries', 'pa-history', 'pa-analysis']);
    await result.mutate();
    return version;
  }

  async function reopenEntry(entryId: string, payload: PAEntryReopen): Promise<PAVersion> {
    const version = await paResultsApi.reopenEntry(entryId, payload);
    await invalidateManagerSWR(['pa-entries', 'pa-history', 'pa-analysis']);
    await result.mutate();
    return version;
  }

  return { entries: result.data?.items ?? [], nextCursor: result.data?.nextCursor ?? null, ...result, refresh: result.mutate, createEntry, correctEntry, voidEntry, reopenEntry };
}

export function usePAHistory(filters: PAHistoryFilters | null) {
  const sessionKey = useManagerSessionKey();
  const key: PAKey | null = sessionKey && filters?.sectorId && filters.insurancePlanId
    ? ['pa-history', sessionKey, filters]
    : null;
  const result = useSWR<PAListResponse<PAVersion>>(
    key,
    () => paResultsApi.listHistory(filters!),
    swrConfig
  );
  return { versions: result.data?.items ?? [], nextCursor: result.data?.nextCursor ?? null, ...result, refresh: result.mutate };
}

export function usePAAnalysis(
  campaignId: string | null,
  sectorId: string | null,
  insurancePlanId: string | null,
  windowDays: PAAnalysisWindowDays
) {
  const sessionKey = useManagerSessionKey();
  const complete = Boolean(campaignId && sectorId && insurancePlanId);
  const key: PAKey | null = sessionKey && complete
    ? ['pa-analysis', sessionKey, campaignId, sectorId, insurancePlanId, windowDays]
    : null;
  const result = useSWR<PAAnalysis | null>(
    key,
    () => (complete ? paResultsApi.getAnalysis(campaignId!, sectorId!, insurancePlanId!, windowDays) : null),
    swrConfig
  );
  return { analysis: result.data, ...result, refresh: result.mutate };
}
