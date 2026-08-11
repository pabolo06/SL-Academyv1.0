/**
 * Manager Cockpit API client.
 *
 * Exposes read-only aggregated risk and intervention endpoints
 * scoped to the manager's hospital. All mutations (create/update
 * interventions, review criticality) use separate dedicated methods
 * with idempotency keys.
 */

import { fetchApi } from './client';
import type {
  ApiRiskLevel,
  ManagerCockpitFilters,
  ManagerCockpitResponse,
  DoctorDossier,
  TeamDossier,
  TrackManagementIndicatorsFilters,
  TrackManagementIndicatorsResponse,
} from '@/types';
import { adaptCockpitResponse } from './adapters';
import { buildQueryString } from './query';

function toApiRiskLevel(value: ManagerCockpitFilters['riskLevel']): ApiRiskLevel | null | undefined {
  if (value === 'Alto') return 'high';
  if (value === 'Medio') return 'medium';
  if (value === 'Baixo') return 'low';
  return value;
}

function _cockpitQuery(filters: ManagerCockpitFilters): string {
  return buildQueryString({
    risk_level: toApiRiskLevel(filters.riskLevel),
    team_id: filters.teamId,
    track_id: filters.trackId,
    doubt_status: filters.doubtStatus,
    has_schedule_exposure: filters.hasScheduleExposure,
    cursor: filters.cursor,
  });
}

export const cockpitApi = {
  /**
   * Returns the hospital-scoped operational cockpit grouped by team.
   * TTL: 60 s (SPEC maximum for managerial cockpit).
   */
  getCockpit: async (
    filters: ManagerCockpitFilters = {},
    options: RequestInit = {}
  ): Promise<ManagerCockpitResponse> => {
    const response = await fetchApi<Parameters<typeof adaptCockpitResponse>[0]>(
      `/api/manager/cockpit${_cockpitQuery(filters)}`,
      options
    );
    return adaptCockpitResponse(response);
  },

  /** Returns the team educational dossier (read-only). */
  getTeamDossier: (teamId: string, options: RequestInit = {}) =>
    fetchApi<TeamDossier>(`/api/manager/teams/${teamId}/dossier`, options),

  /** Returns the individual doctor educational dossier (read-only). */
  getDoctorDossier: (doctorId: string, options: RequestInit = {}) =>
    fetchApi<DoctorDossier>(`/api/manager/doctors/${doctorId}/dossier`, options),

  /** Returns track management indicators, optionally filtered. */
  getTrackIndicators: (
    filters: TrackManagementIndicatorsFilters = {},
    options: RequestInit = {}
  ) =>
    fetchApi<TrackManagementIndicatorsResponse>(
      `/api/manager/tracks/indicators${buildQueryString({
        track_id: filters.track_id,
        team_id: filters.team_id,
      })}`,
      options
    ),
};
