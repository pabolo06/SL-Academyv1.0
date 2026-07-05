import type {
  EducationalIntervention,
  InterventionCreate,
  InterventionFilters,
  InterventionUpdate,
} from '@/types';
import { fetchApi } from './client';
import { buildQueryString } from './query';

export const interventionsApi = {
  list: (filters: InterventionFilters = {}) =>
    fetchApi<EducationalIntervention[]>(
      `/api/manager/interventions${buildQueryString({
        team_id: filters.team_id,
        doctor_id: filters.doctor_id,
        track_id: filters.track_id,
        doubt_id: filters.doubt_id,
        status: filters.status,
        is_overdue: filters.is_overdue,
      })}`
    ),

  create: (payload: InterventionCreate, idempotencyKey: string) =>
    fetchApi<EducationalIntervention>('/api/manager/interventions', {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Idempotency-Key': idempotencyKey },
    }),

  update: (interventionId: string, payload: InterventionUpdate, idempotencyKey: string) =>
    fetchApi<EducationalIntervention>(`/api/manager/interventions/${interventionId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
};
