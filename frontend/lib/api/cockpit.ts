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
  CockpitFilters,
  CockpitResponse,
  DoctorDossier,
  TeamDossier,
  TrackManagementIndicatorsFilters,
  TrackManagementIndicatorsResponse,
} from '@/types';
import { buildQueryString } from './query';

function _cockpitQuery(filters: CockpitFilters): string {
  return buildQueryString({
    risk_level: filters.risk_level,
    team_id: filters.team_id,
    track_id: filters.track_id,
    doubt_status: filters.doubt_status,
    has_schedule_exposure: filters.has_schedule_exposure,
  });
}

export const cockpitApi = {
  /**
   * Returns the hospital-scoped operational cockpit grouped by team.
   * TTL: 60 s (SPEC maximum for managerial cockpit).
   */
  getCockpit: (filters: CockpitFilters = {}, options: RequestInit = {}) =>
    fetchApi<CockpitResponse>(`/api/manager/cockpit${_cockpitQuery(filters)}`, options),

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
