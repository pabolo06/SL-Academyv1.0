'use client';

import useSWR, { mutate as mutateGlobal } from 'swr';
import type {
  CockpitFilters,
  DoctorDossier,
  DoubtCriticalityUpdate,
  EducationalIntervention,
  HospitalTeamCreate,
  HospitalTeamListItem,
  HospitalTeamUpdate,
  InterventionCreate,
  InterventionFilters,
  InterventionStatus,
  InterventionUpdate,
  ManagerialDoubtFilters,
  ManagerAITaskStatus,
  TeamDossier,
  TrackManagementIndicatorsFilters,
} from '@/types';
import { aiApi, cockpitApi, doubtApi, interventionsApi, teamsApi, trackApi } from '@/lib/api';
import type { TeamListFilters } from '@/lib/api/teams';

const MANAGER_REFRESH_INTERVAL = 60_000;

type ManagerKey =
  | readonly ['manager-cockpit', CockpitFilters]
  | readonly ['manager-teams', TeamListFilters]
  | readonly ['manager-team-dossier', string]
  | readonly ['manager-doctor-dossier', string]
  | readonly ['manager-interventions', InterventionFilters]
  | readonly ['manager-doubts', ManagerialDoubtFilters]
  | readonly ['manager-track-indicators', TrackManagementIndicatorsFilters]
  | readonly ['manager-ai-task', string];

const swrConfig = {
  revalidateOnFocus: false,
  revalidateOnReconnect: true,
  errorRetryCount: 2,
};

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

export async function invalidateManagerSWR(prefixes?: string[]): Promise<void> {
  const selectedPrefixes = prefixes ?? [
    'manager-cockpit',
    'manager-teams',
    'manager-team-dossier',
    'manager-doctor-dossier',
    'manager-interventions',
    'manager-doubts',
    'manager-track-indicators',
  ];

  await mutateGlobal(
    (key) => isManagerKey(key, selectedPrefixes),
    undefined,
    { revalidate: true }
  );
}

export function useManagerCockpit(filters: CockpitFilters = {}) {
  const key: ManagerKey = ['manager-cockpit', filters];
  const { data, error, isLoading, mutate } = useSWR(
    key,
    () => cockpitApi.getCockpit(filters),
    { ...swrConfig, refreshInterval: MANAGER_REFRESH_INTERVAL }
  );

  return {
    cockpit: data,
    isLoading,
    isError: error,
    refresh: mutate,
  };
}

export function useTeams(filters: TeamListFilters = {}) {
  const key: ManagerKey = ['manager-teams', filters];
  const { data, error, isLoading, mutate } = useSWR(
    key,
    () => teamsApi.list(filters),
    swrConfig
  );

  async function createTeam(payload: HospitalTeamCreate): Promise<HospitalTeamListItem> {
    const created = await teamsApi.create(payload);
    await invalidateManagerSWR(['manager-teams', 'manager-cockpit']);
    return created;
  }

  async function updateTeam(
    teamId: string,
    payload: HospitalTeamUpdate
  ): Promise<HospitalTeamListItem> {
    const updated = await teamsApi.update(teamId, payload);
    await invalidateManagerSWR([
      'manager-teams',
      'manager-cockpit',
      'manager-team-dossier',
      'manager-track-indicators',
    ]);
    return updated;
  }

  async function assignDoctor(
    teamId: string,
    doctorId: string,
    idempotencyKey = makeIdempotencyKey('team-assignment')
  ) {
    const assignment = await teamsApi.assignDoctor(teamId, doctorId, idempotencyKey);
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
    const assignment = await teamsApi.removeDoctor(teamId, doctorId, idempotencyKey);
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
    assignDoctor,
    removeDoctor,
  };
}

export function useTeamDossier(teamId: string | null) {
  const key: ManagerKey | null = teamId ? ['manager-team-dossier', teamId] : null;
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
  const key: ManagerKey | null = doctorId ? ['manager-doctor-dossier', doctorId] : null;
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
  const key: ManagerKey = ['manager-interventions', filters];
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
  const key: ManagerKey = ['manager-doubts', filters];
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
  const key: ManagerKey = ['manager-track-indicators', filters];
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
  const key: ManagerKey | null = taskId ? ['manager-ai-task', taskId] : null;
  const { data, error, isLoading, mutate } = useSWR<ManagerAITaskStatus<T> | null>(
    key,
    () => (taskId ? aiApi.getManagerTask<T>(taskId) : null),
    {
      ...swrConfig,
      refreshInterval: (latestData) => {
        if (!latestData) return 2_000;
        return latestData.status === 'completed' || latestData.status === 'failed' ? 0 : 2_000;
      },
    }
  );

  return {
    task: data,
    isLoading,
    isError: error,
    refresh: mutate,
  };
}

export const managerOpenInterventionsFilter = {
  status: 'open' satisfies InterventionStatus,
};
