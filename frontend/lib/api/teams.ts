import type {
  DoctorTeamAssignment,
  HospitalTeamCreate,
  HospitalTeamListItem,
  HospitalTeamUpdate,
} from '@/types';
import { fetchApi } from './client';
import { buildQueryString } from './query';

export interface TeamListFilters {
  is_active?: boolean | null;
  include_inactive?: boolean | null;
  search?: string | null;
}

export const teamsApi = {
  list: (filters: TeamListFilters = {}) =>
    fetchApi<HospitalTeamListItem[]>(
      `/api/manager/teams${buildQueryString({
        is_active: filters.is_active,
        include_inactive: filters.include_inactive,
        search: filters.search,
      })}`
    ),

  create: (payload: HospitalTeamCreate) =>
    fetchApi<HospitalTeamListItem>('/api/manager/teams', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  update: (teamId: string, payload: HospitalTeamUpdate) =>
    fetchApi<HospitalTeamListItem>(`/api/manager/teams/${teamId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  assignDoctor: (teamId: string, doctorId: string, idempotencyKey: string) =>
    fetchApi<DoctorTeamAssignment>(`/api/manager/teams/${teamId}/doctors/${doctorId}`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
    }),

  removeDoctor: (teamId: string, doctorId: string, idempotencyKey: string) =>
    fetchApi<DoctorTeamAssignment>(`/api/manager/teams/${teamId}/doctors/${doctorId}`, {
      method: 'DELETE',
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
};
