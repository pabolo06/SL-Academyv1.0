'use client';

import { useCallback, useEffect, useState } from 'react';
import useSWR, { mutate as mutateGlobal } from 'swr';
import type {
  ManagerCockpitFilters,
  DoctorDossier,
  DoubtCriticalityUpdate,
  EducationalIntervention,
  HospitalSector,
  HospitalSectorCreate,
  HospitalTeamCreate,
  HospitalTeamListItem,
  HospitalTeamUpdate,
  InterventionCreate,
  InterventionFilters,
  InterventionStatus,
  InterventionUpdate,
  ManagerialDoubtFilters,
  ManagerAITaskStatus,
  ManagerAITaskStatusValue,
  MandatoryCampaign,
  TeamDossier,
  TrackManagementIndicatorsFilters,
} from '@/types';
import {
  aiApi,
  cockpitApi,
  doubtApi,
  interventionsApi,
  mandatoryCampaignsApi,
  teamsApi,
  trackApi,
} from '@/lib/api';
import { ApiError } from '@/lib/api/client';
import type { TeamListFilters } from '@/lib/api/teams';
import { useAuth } from '@/lib/hooks/useAuth';

const MANAGER_REFRESH_INTERVAL = 60_000;

type ManagerKey = readonly [string, string, ...unknown[]];

const swrConfig = {
  revalidateOnFocus: false,
  revalidateOnReconnect: true,
  errorRetryCount: 2,
};

export const MANAGER_AI_POLL_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 10_000] as const;
export const MANAGER_AI_MAX_POLLS = 30;
export const MANAGER_AI_TIMEOUT_MS = 120_000;
const MANAGER_AI_TERMINAL_STATUSES: ManagerAITaskStatusValue[] = [
  'SUCCESS',
  'FAILURE',
  'REVOKED',
];

function isAbortError(error: unknown): boolean {
  return (typeof DOMException !== 'undefined' && error instanceof DOMException)
    ? error.name === 'AbortError'
    : error instanceof Error && error.name === 'AbortError';
}

export function isRetryableManagerAiError(error: unknown): boolean {
  return error instanceof ApiError && [404, 408, 429, 503].includes(error.status);
}

function isManagerKey(key: unknown, prefixes: string[]): boolean {
  return Array.isArray(key) && typeof key[0] === 'string' && prefixes.includes(key[0]);
}

export function makeIdempotencyKey(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

function useSessionKey(): string | null {
  const { user } = useAuth();
  return user?.role === 'manager' ? `${user.hospital_id}:${user.id}` : null;
}

export function serializeManagerCockpitFilters(filters: ManagerCockpitFilters): string {
  return JSON.stringify({
    riskLevel: filters.riskLevel ?? null,
    teamId: filters.teamId ?? null,
    trackId: filters.trackId ?? null,
    doubtStatus: filters.doubtStatus ?? null,
    hasScheduleExposure: filters.hasScheduleExposure ?? null,
    cursor: filters.cursor ?? null,
  });
}

export async function invalidateManagerSWR(prefixes?: string[]): Promise<void> {
  const selectedPrefixes = prefixes ?? [
    'manager-cockpit',
    'manager-teams',
    'manager-team-dossier',
    'manager-doctor-dossier',
    'manager-interventions',
    'manager-doubts',
    'manager-track-indicators',
    'mandatory-campaign',
    'pa-campaigns',
    'pa-sectors',
    'pa-insurance-plans',
    'pa-entries',
    'pa-history',
    'pa-analysis',
  ];

  await mutateGlobal(
    (key) => isManagerKey(key, selectedPrefixes),
    undefined,
    { revalidate: true }
  );
}

export function useManagerCockpit(filters: ManagerCockpitFilters = {}) {
  const sessionKey = useSessionKey();
  const serializedFilters = serializeManagerCockpitFilters(filters);
  const key: ManagerKey | null = sessionKey
    ? ['manager-cockpit', sessionKey, serializedFilters]
    : null;
  const { data, error, isLoading, isValidating, mutate } = useSWR(
    key,
    () => cockpitApi.getCockpit(filters),
    { ...swrConfig, refreshInterval: MANAGER_REFRESH_INTERVAL }
  );

  return {
    cockpit: data,
    nextCursor: data?.nextCursor ?? null,
    isLoading,
    isValidating,
    isError: error,
    refresh: mutate,
    mutate,
  };
}

export function useTeams(filters: TeamListFilters = {}) {
  const sessionKey = useSessionKey();
  const key: ManagerKey | null = sessionKey ? ['manager-teams', sessionKey, filters] : null;
  const { data, error, isLoading, mutate } = useSWR(
    key,
    () => teamsApi.listTeams(filters),
    swrConfig
  );

  async function createTeam(payload: HospitalTeamCreate): Promise<HospitalTeamListItem> {
    const created = await teamsApi.createTeam(payload);
    await invalidateManagerSWR(['manager-teams', 'manager-sectors', 'manager-cockpit']);
    return created;
  }

  async function updateTeam(
    teamId: string,
    payload: HospitalTeamUpdate
  ): Promise<HospitalTeamListItem> {
    const updated = await teamsApi.updateTeam(teamId, payload);
    await invalidateManagerSWR([
      'manager-teams',
      'manager-cockpit',
      'manager-team-dossier',
      'manager-track-indicators',
    ]);
    return updated;
  }

  async function deleteTeam(teamId: string): Promise<HospitalTeamListItem> {
    const deleted = await teamsApi.deleteTeam(teamId);
    await invalidateManagerSWR([
      'manager-teams',
      'manager-cockpit',
      'manager-team-dossier',
      'manager-track-indicators',
    ]);
    return deleted;
  }

  async function assignDoctor(
    teamId: string,
    doctorId: string,
    idempotencyKey = makeIdempotencyKey('team-assignment')
  ) {
    const assignment = await teamsApi.assignDoctor(
      teamId,
      { doctorId, role: 'member', isPrimary: true },
      idempotencyKey
    );
    await invalidateManagerSWR([
      'manager-teams',
      'manager-cockpit',
      'manager-team-dossier',
      'manager-doctor-dossier',
      'manager-doubts',
      'manager-track-indicators',
    ]);
    return assignment;
  }

  async function removeDoctor(
    teamId: string,
    doctorId: string,
    idempotencyKey = makeIdempotencyKey('team-assignment-remove')
  ) {
    const assignment = await teamsApi.removePrimaryDoctor(teamId, doctorId, idempotencyKey);
    await invalidateManagerSWR([
      'manager-teams',
      'manager-cockpit',
      'manager-team-dossier',
      'manager-doctor-dossier',
      'manager-doubts',
      'manager-track-indicators',
    ]);
    return assignment;
  }

  return {
    teams: data,
    isLoading,
    isError: error,
    refresh: mutate,
    createTeam,
    updateTeam,
    deleteTeam,
    assignDoctor,
    removeDoctor,
  };
}

export function useSectors() {
  const sessionKey = useSessionKey();
  const key: ManagerKey | null = sessionKey ? ['manager-sectors', sessionKey] : null;
  const { data, error, isLoading, mutate } = useSWR(key, teamsApi.listSectors, swrConfig);

  async function createSector(payload: HospitalSectorCreate): Promise<HospitalSector> {
    const created = await teamsApi.createSector(payload);
    await invalidateManagerSWR(['manager-sectors', 'manager-teams']);
    return created;
  }

  async function deleteSector(sectorId: string): Promise<HospitalSector> {
    const deleted = await teamsApi.deleteSector(sectorId);
    await invalidateManagerSWR(['manager-sectors', 'manager-teams']);
    return deleted;
  }

  return {
    sectors: data ?? [],
    isLoading,
    isError: error,
    refresh: mutate,
    createSector,
    deleteSector,
  };
}

export function useTeamDossier(teamId: string | null) {
  const sessionKey = useSessionKey();
  const key: ManagerKey | null = sessionKey && teamId
    ? ['manager-team-dossier', sessionKey, teamId]
    : null;
  const { data, error, isLoading, mutate } = useSWR<TeamDossier | null>(
    key,
    () => (teamId ? cockpitApi.getTeamDossier(teamId) : null),
    swrConfig
  );

  return {
    dossier: data,
    isLoading,
    isError: error,
    refresh: mutate,
  };
}

export function useDoctorDossier(doctorId: string | null) {
  const sessionKey = useSessionKey();
  const key: ManagerKey | null = sessionKey && doctorId
    ? ['manager-doctor-dossier', sessionKey, doctorId]
    : null;
  const { data, error, isLoading, mutate } = useSWR<DoctorDossier | null>(
    key,
    () => (doctorId ? cockpitApi.getDoctorDossier(doctorId) : null),
    swrConfig
  );

  return {
    dossier: data,
    isLoading,
    isError: error,
    refresh: mutate,
  };
}

export function useInterventions(filters: InterventionFilters = {}) {
  const sessionKey = useSessionKey();
  const key: ManagerKey | null = sessionKey
    ? ['manager-interventions', sessionKey, filters]
    : null;
  const { data, error, isLoading, mutate } = useSWR(
    key,
    () => interventionsApi.list(filters),
    { ...swrConfig, refreshInterval: MANAGER_REFRESH_INTERVAL }
  );

  async function createIntervention(
    payload: InterventionCreate,
    idempotencyKey = makeIdempotencyKey('intervention-create')
  ): Promise<EducationalIntervention> {
    const intervention = await interventionsApi.create(payload, idempotencyKey);
    await invalidateManagerSWR([
      'manager-interventions',
      'manager-cockpit',
      'manager-team-dossier',
      'manager-doctor-dossier',
      'manager-doubts',
      'manager-track-indicators',
    ]);
    return intervention;
  }

  async function updateIntervention(
    interventionId: string,
    payload: InterventionUpdate,
    idempotencyKey = makeIdempotencyKey('intervention-update')
  ): Promise<EducationalIntervention> {
    const intervention = await interventionsApi.update(interventionId, payload, idempotencyKey);
    await invalidateManagerSWR([
      'manager-interventions',
      'manager-cockpit',
      'manager-team-dossier',
      'manager-doctor-dossier',
      'manager-doubts',
      'manager-track-indicators',
    ]);
    return intervention;
  }

  return {
    interventions: data,
    isLoading,
    isError: error,
    refresh: mutate,
    createIntervention,
    updateIntervention,
  };
}

export function useManagerDoubts(filters: ManagerialDoubtFilters = {}) {
  const sessionKey = useSessionKey();
  const key: ManagerKey | null = sessionKey ? ['manager-doubts', sessionKey, filters] : null;
  const { data, error, isLoading, mutate } = useSWR(
    key,
    () => doubtApi.getManager(filters),
    { ...swrConfig, refreshInterval: MANAGER_REFRESH_INTERVAL }
  );

  async function reviewCriticality(
    doubtId: string,
    payload: DoubtCriticalityUpdate,
    idempotencyKey = makeIdempotencyKey('doubt-criticality')
  ) {
    const doubt = await doubtApi.reviewCriticality(doubtId, payload, idempotencyKey);
    await invalidateManagerSWR([
      'manager-doubts',
      'manager-cockpit',
      'manager-team-dossier',
      'manager-doctor-dossier',
      'manager-track-indicators',
    ]);
    return doubt;
  }

  return {
    doubts: data,
    isLoading,
    isError: error,
    refresh: mutate,
    reviewCriticality,
  };
}

export function useTrackIndicators(filters: TrackManagementIndicatorsFilters = {}) {
  const sessionKey = useSessionKey();
  const key: ManagerKey | null = sessionKey
    ? ['manager-track-indicators', sessionKey, filters]
    : null;
  const { data, error, isLoading, mutate } = useSWR(
    key,
    () => trackApi.getTrackIndicators(filters),
    swrConfig
  );

  return {
    indicators: data,
    isLoading,
    isError: error,
    refresh: mutate,
  };
}

export function useAiTask<T = unknown>(taskId: string | null) {
  const sessionKey = useSessionKey();
  const [task, setTask] = useState<ManagerAITaskStatus<T> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isTimeout, setIsTimeout] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const startedAt = Date.now();
    let queryCount = 0;

    setTask(null);
    setError(null);
    setIsTimeout(false);

    if (!sessionKey || !taskId) {
      setIsLoading(false);
      return () => controller.abort();
    }

    setIsLoading(true);

    const finishTimeout = () => {
      if (cancelled) return;
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
      setIsLoading(false);
      setIsTimeout(true);
    };

    const timeoutTimer = setTimeout(finishTimeout, MANAGER_AI_TIMEOUT_MS);

    const handleSessionExpired = () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
      clearTimeout(timeoutTimer);
      setIsLoading(false);
    };
    window.addEventListener('sl-academy:session-expired', handleSessionExpired);

    const poll = async (): Promise<void> => {
      if (cancelled) return;
      if (queryCount >= MANAGER_AI_MAX_POLLS || Date.now() - startedAt >= MANAGER_AI_TIMEOUT_MS) {
        finishTimeout();
        return;
      }

      queryCount += 1;
      try {
        const nextTask = await aiApi.getManagerTask<T>(taskId, controller.signal);
        if (cancelled) return;
        setTask(nextTask);
        if (MANAGER_AI_TERMINAL_STATUSES.includes(nextTask.status)) {
          if (timeoutTimer) clearTimeout(timeoutTimer);
          setIsLoading(false);
          return;
        }

        if (queryCount >= MANAGER_AI_MAX_POLLS) {
          finishTimeout();
          return;
        }

        const delay = MANAGER_AI_POLL_DELAYS_MS[
          Math.min(queryCount - 1, MANAGER_AI_POLL_DELAYS_MS.length - 1)
        ];
        const remainingTime = MANAGER_AI_TIMEOUT_MS - (Date.now() - startedAt);
        timer = setTimeout(() => void poll(), Math.min(delay, Math.max(remainingTime, 0)));
      } catch (pollError: unknown) {
        if (cancelled || isAbortError(pollError)) return;
        if (timeoutTimer) clearTimeout(timeoutTimer);
        setError(pollError);
        setIsLoading(false);
      }
    };

    void poll();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      window.removeEventListener('sl-academy:session-expired', handleSessionExpired);
    };
  }, [retryToken, sessionKey, taskId]);

  const refresh = useCallback(() => {
    setTask(null);
    setError(null);
    setIsTimeout(false);
    setRetryToken((value) => value + 1);
  }, []);

  return {
    task,
    isLoading,
    isError: error,
    isTimeout,
    canRetry: Boolean(error) && isRetryableManagerAiError(error),
    refresh,
  };
}

async function resolveMandatoryCampaign(trackId: string): Promise<MandatoryCampaign | null> {
  const current = await mandatoryCampaignsApi.list({ trackId });
  const currentItem = current.items[0];
  if (currentItem) return mandatoryCampaignsApi.get(currentItem.id);

  // Archived campaigns are terminal. Keep the latest archived detail visible after
  // the current campaign disappears so refresh cannot create a replacement draft.
  const archived = await mandatoryCampaignsApi.list({ trackId, status: 'archived', limit: 1 });
  const archivedItem = archived.items[0];
  if (archivedItem) return mandatoryCampaignsApi.get(archivedItem.id);

  const created = await mandatoryCampaignsApi.create({ trackId });
  return mandatoryCampaignsApi.get(created.id);
}

export function useMandatoryCampaign(trackId: string | null) {
  const sessionKey = useSessionKey();
  const key: ManagerKey | null = sessionKey && trackId
    ? ['mandatory-campaign', sessionKey, trackId]
    : null;
  const { data, error, isLoading, mutate } = useSWR<MandatoryCampaign | null>(
    key,
    () => (trackId ? resolveMandatoryCampaign(trackId) : null),
    swrConfig
  );

  return {
    campaign: data,
    isLoading,
    isError: error,
    refresh: mutate,
    mutate,
  };
}

export const managerOpenInterventionsFilter = {
  status: 'open' satisfies InterventionStatus,
};
